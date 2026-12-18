/**
 * Android Provider seam contract (M4-03, supplement §6.3 / §6.4).
 *
 * The upstream `ctx.fs` / `ctx.subprocess` Definition module is not present in
 * this baseline, so this module implements the local, fail-closed Provider
 * seam and its seven cross-consumer contracts without guessing upstream
 * registration signatures. `ctx.sandbox` is not mounted: Android UID DAC +
 * app SELinux sandbox + seccomp-bpf + scoped storage remain the real boundary.
 *
 * The execution world pairs `fs` and `subprocess` over one opaque coordinate
 * namespace. Consumers receive opaque `targetKey` tokens and must ask the
 * Provider for `processPath` / `processPathFromHostPath` / `fileUrl` /
 * `contains`; parsing or deriving a path from a token fails closed.
 * @module dsh-mobile-v1/android-provider
 */
import { constants as fsConstants, createReadStream, existsSync } from 'node:fs'
import * as fsp from 'node:fs/promises'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Code raised whenever no Provider backend is available (fail-closed). */
export const SANDBOX_UNAVAILABLE = 'SANDBOX_UNAVAILABLE'
/** Only these modes are sent to the Provider; danger-full-access bypasses it. */
export const PROVIDER_SANDBOX_MODES = Object.freeze(['read-only', 'workspace-write'])
/** Launch modes understood by the execution world. */
export const SANDBOX_MODES = Object.freeze(['read-only', 'workspace-write', 'danger-full-access'])
/** Closed fs-observation-policy shape; default is disabled. */
export const FS_OBSERVATION_POLICY_DEFAULT = Object.freeze({ disabled: true })
/** Probe timeout ceiling from §6.3 contract 5. */
export const PROVIDER_PROBE_TIMEOUT_MS = 5000

const TARGET_KEY_PREFIX = 'tk1'
const OBSERVATION_OPERATIONS = Object.freeze(['read', 'write', 'stat', 'list', 'contains', 'process-path'])
const OBSERVATION_OUTCOMES = Object.freeze(['allowed', 'denied'])
const RUNNER_FAILURE_RULES = Object.freeze({
  'spawn-failed': 'RUNNER_SPAWN_FAILED',
  'binary-missing': 'RUNNER_BINARY_MISSING',
  'exec-format': 'RUNNER_EXEC_FORMAT',
  'timeout': 'RUNNER_TIMEOUT',
  'runner-unavailable': 'RUNNER_UNAVAILABLE',
})
const DENIAL_SIGNATURES = Object.freeze({
  bwrap: Object.freeze(['EROFS']),
  landlock: Object.freeze(['EACCES']),
  seatbelt: Object.freeze(['EPERM']),
  android: Object.freeze(['EACCES', 'EPERM']),
  poc: Object.freeze([]),
})

/** Structured fail-closed error with required `details`. */
export function providerError(code, message, details = {}) {
  const error = new Error(message)
  error.code = code
  error.details = details
  return error
}

/** Validate and normalize the optional fs-observation policy (default disabled). */
export function normalizeFsObservationPolicy(input) {
  if (input === undefined || input === null) return { ...FS_OBSERVATION_POLICY_DEFAULT }
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw providerError('invalid-fs-observation-policy', 'fs-observation-policy 必须是对象', {
      allowed: ['disabled'],
    })
  }
  if (input.disabled === undefined) return { ...FS_OBSERVATION_POLICY_DEFAULT }
  if (typeof input.disabled !== 'boolean') {
    throw providerError('invalid-fs-observation-policy', 'fs-observation-policy.disabled 必须是布尔值', {
      allowed: ['disabled'],
    })
  }
  return { disabled: input.disabled }
}

/**
 * Observe one FS Provider operation. Disabled by default; when enabled only
 * closed enums reach the sink (diagnostic log / stability panel read-only),
 * never paths, values, targetKey strings, or raw entries.
 * @returns {boolean} whether an event was emitted.
 */
export function emitFsObservation(policyInput, sink, input = {}) {
  const policy = normalizeFsObservationPolicy(policyInput)
  if (policy.disabled) return false
  if (typeof sink !== 'function') {
    throw providerError('invalid-fs-observation-sink', '启用观察策略需要只读诊断 sink', {})
  }
  const operation = input.operation
  const outcome = input.outcome
  if (!OBSERVATION_OPERATIONS.includes(operation) || !OBSERVATION_OUTCOMES.includes(outcome)) {
    throw providerError('invalid-fs-observation-event', '观察事件操作或结果不在封闭枚举内', {
      operations: [...OBSERVATION_OPERATIONS],
      outcomes: [...OBSERVATION_OUTCOMES],
    })
  }
  sink(Object.freeze({ kind: 'fs-observation', operation, outcome }))
  return true
}

/** Route a launch mode: only read-only/workspace-write use the Provider. */
export function routeSandboxMode(mode) {
  if (mode === 'danger-full-access') return { useProvider: false, mode }
  if (PROVIDER_SANDBOX_MODES.includes(mode)) return { useProvider: true, mode }
  throw providerError('invalid-sandbox-mode', '未知的 SandboxMode', {
    modes: [...SANDBOX_MODES],
  })
}

/**
 * Execute one operation under a mode without silent passthrough. Removing the
 * Provider makes restricted modes fail with `SANDBOX_UNAVAILABLE`; only
 * `danger-full-access` spawns raw argv directly.
 */
export async function runWithSandboxMode(input) {
  const route = routeSandboxMode(input?.mode)
  if (!route.useProvider) {
    if (typeof input.rawSpawn !== 'function') {
      throw providerError('invalid-argument', 'danger-full-access 需要原始 spawn 调用', {})
    }
    return input.rawSpawn()
  }
  const provider = input.provider ?? null
  if (provider === null) {
    throw providerError(SANDBOX_UNAVAILABLE, 'Android Provider 不可用，受限模式已拒绝', {
      mode: route.mode,
      reason: 'provider-missing',
    })
  }
  if (provider.descriptor?.enforcement === 'partial') {
    assertPocUsable(provider.descriptor, input.now)
  }
  if (typeof input.run !== 'function') {
    throw providerError('invalid-argument', '受限模式需要 Provider 执行回调', {})
  }
  // Contract 6: policy travels with the call, never the Provider identity.
  return input.run(provider, input.policy)
}

/**
 * POC Provider descriptor: temporary, partial enforcement, audited, with an
 * explicit expiry/migration item. Never claims a mounted sandbox.
 */
export function createPocProviderDescriptor(input = {}) {
  const dueAt = input.migrationDueAt
  if (!Number.isFinite(dueAt) || dueAt <= 0) {
    throw providerError('migration-item-missing', 'POC Provider 必须有到期迁移项', {
      required: ['migrationDueAt'],
    })
  }
  return Object.freeze({
    provider: 'poc',
    enforcement: 'partial',
    sandboxed: false,
    sandboxMounted: false,
    sandboxProviderState: 'poc',
    permissionTier: 'admin',
    audit: true,
    migrationDueAt: dueAt,
    migrationItem: 'replace-poc-provider-with-android-execution-world',
  })
}

/** Reject POC use after its migration deadline; formal editions never report it. */
export function assertPocUsable(descriptor, now = Date.now()) {
  if (!descriptor || descriptor.provider !== 'poc' || descriptor.enforcement !== 'partial') return
  if (!Number.isFinite(descriptor.migrationDueAt) || descriptor.migrationDueAt <= now) {
    throw providerError(SANDBOX_UNAVAILABLE, 'POC Provider 已到期，禁止继续使用', {
      reason: 'poc-expired',
    })
  }
}

/** Audit row for POC use: closed fields only, no paths or credentials. */
export function pocAuditEvent(descriptor, input = {}) {
  assertPocUsable(descriptor, input.now)
  return Object.freeze({
    kind: 'audit',
    action: 'provider-use',
    provider: 'poc',
    enforcement: 'partial',
    permissionTier: 'admin',
    operation: typeof input.operation === 'string' ? input.operation.slice(0, 64) : 'unknown',
  })
}

/** Runner failure rules run first; they are a closed local rule set. */
export function runnerFailureRule(id) {
  if (typeof id !== 'string') return null
  return Object.hasOwn(RUNNER_FAILURE_RULES, id) ? RUNNER_FAILURE_RULES[id] : null
}

/** Denial signatures are backend-local dialects; never a cross-backend union. */
export function denialSignaturesFor(backend) {
  if (!Object.hasOwn(DENIAL_SIGNATURES, backend)) return null
  return DENIAL_SIGNATURES[backend]
}

/**
 * Classify a provider failure. Runner failure rules are checked before any
 * backend denial signature and never merged into one set. Unknown backends
 * fail closed as unavailable.
 */
export function classifyProviderFailure(input = {}) {
  const backend = input.backend
  if (input.runnerFailure !== undefined && input.runnerFailure !== null) {
    return {
      kind: 'runner-failure',
      matched: runnerFailureRule(input.runnerFailure) !== null,
      rule: runnerFailureRule(input.runnerFailure),
    }
  }
  const signatures = denialSignaturesFor(backend)
  if (signatures === null) {
    return { kind: 'unavailable', matched: false, code: SANDBOX_UNAVAILABLE, backend }
  }
  return {
    kind: 'denial',
    matched: typeof input.denial === 'string' && signatures.includes(input.denial),
    backend,
    dialect: [...signatures],
  }
}

/**
 * Probe backends in order with a bounded timeout; cache the first available (or
 * all-failed) conclusion for the Provider lifecycle. A null backend list or an
 * all-failed probe yields `SANDBOX_UNAVAILABLE`.
 */
export function createProviderLifecycle(backends = [], options = {}) {
  const timeoutMs = Math.min(
    Math.max(1, Number.isFinite(options.probeTimeoutMs) ? Math.trunc(options.probeTimeoutMs) : PROVIDER_PROBE_TIMEOUT_MS),
    PROVIDER_PROBE_TIMEOUT_MS,
  )
  const list = Array.isArray(backends) ? backends : []
  let cached = null
  let inFlight = null
  async function probeOne(backend) {
    if (!backend || typeof backend.probe !== 'function') return false
    let timer
    try {
      const result = await Promise.race([
        Promise.resolve().then(() => backend.probe({ timeoutMs })),
        new Promise((resolveProbe) => {
          timer = setTimeout(() => resolveProbe(false), timeoutMs)
        }),
      ])
      return result === true
    } catch {
      return false
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
  async function resolveProvider() {
    if (cached !== null) return cached
    if (inFlight !== null) return inFlight
    inFlight = (async () => {
      const attempts = []
      for (const backend of list) {
        const ok = await probeOne(backend)
        attempts.push({ name: typeof backend?.name === 'string' ? backend.name : 'unknown', ok })
        if (ok) {
          cached = { available: true, backend: backend.name ?? null, attempts }
          return cached
        }
      }
      cached = {
        available: false,
        code: SANDBOX_UNAVAILABLE,
        details: { reason: 'no-provider-backend', attempts },
        attempts,
      }
      return cached
    })()
    try {
      return await inFlight
    } finally {
      inFlight = null
    }
  }
  return {
    probeTimeoutMs: timeoutMs,
    resolveProvider,
    reset() {
      cached = null
      inFlight = null
    },
  }
}

function safeRelativePath(value) {
  if (typeof value !== 'string') return null
  if (value.includes('\\') || value.includes('\0')) return null
  const normalized = value.replace(/^\/+/, '')
  if (normalized.split('/').some((part) => part === '..')) return null
  return normalized
}

function encryptCoordinate(secret, coordinate) {
  const key = createHash('sha256').update(secret).digest()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(coordinate), 'utf8'),
    cipher.final(),
  ])
  const tag = cipher.getAuthTag()
  return [
    TARGET_KEY_PREFIX,
    iv.toString('base64url'),
    ciphertext.toString('base64url'),
    tag.toString('base64url'),
  ].join('.')
}

function decryptCoordinate(secret, token) {
  if (typeof token !== 'string') throw providerError('invalid-target-key', 'targetKey 无效', {})
  const parts = token.split('.')
  if (parts.length !== 4 || parts[0] !== TARGET_KEY_PREFIX) {
    throw providerError('invalid-target-key', 'targetKey 无效', {})
  }
  try {
    const key = createHash('sha256').update(secret).digest()
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64url'))
    decipher.setAuthTag(Buffer.from(parts[3], 'base64url'))
    const plain = Buffer.concat([
      decipher.update(Buffer.from(parts[2], 'base64url')),
      decipher.final(),
    ]).toString('utf8')
    const parsed = JSON.parse(plain)
    const p = safeRelativePath(parsed?.p)
    if (typeof parsed?.w !== 'string' || parsed.w === '' || p === null) {
      throw new Error('bad coordinate')
    }
    return { workspaceId: parsed.w, relativePath: p }
  } catch {
    throw providerError('invalid-target-key', 'targetKey 无效', {})
  }
}

function insideRoot(realRoot, realTarget) {
  const rel = relative(realRoot, realTarget)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function versionOf(info) {
  return `${info.ino ?? 0}:${info.size ?? 0}:${info.mtimeMs ?? 0}`
}

function typeOf(info) {
  if (info.isFile && info.isFile()) return 'file'
  if (info.isDirectory && info.isDirectory()) return 'directory'
  if (info.isSymbolicLink && info.isSymbolicLink()) return 'symlink'
  return 'other'
}

function fsFailure(code, message, details = {}) {
  return providerError(code, message, details)
}

function errnoFailure(error, fallbackMessage) {
  if (error && typeof error === 'object' && typeof error.code === 'string' && error.code.startsWith('FS_')) return error
  const code = error?.code
  if (code === 'ENOENT') return fsFailure('FS_NOT_FOUND', fallbackMessage, { errno: code })
  if (code === 'EACCES' || code === 'EPERM') return fsFailure('FS_PERMISSION_DENIED', fallbackMessage, { errno: code })
  if (code === 'EISDIR') return fsFailure('FS_NOT_REGULAR_FILE', fallbackMessage, { errno: code })
  if (code === 'ENOTDIR') return fsFailure('FS_NOT_DIRECTORY', fallbackMessage, { errno: code })
  if (code === 'EEXIST') return fsFailure('FS_ALREADY_EXISTS', fallbackMessage, { errno: code })
  return fsFailure('FS_IO_ERROR', fallbackMessage, { errno: typeof code === 'string' ? code : 'unknown' })
}

/**
 * Create one Android execution world (`fs` + `subprocess`) over an opaque
 * targetKey namespace. Both providers share the same root and mode; mounting
 * `sandbox` is intentionally absent.
 */
export function createAndroidProviderGroup(options = {}) {
  const kind = options.provider ?? 'android'
  if (kind !== 'android' && kind !== 'poc') {
    throw providerError(SANDBOX_UNAVAILABLE, '未知的 Provider 类型', { provider: kind })
  }
  const root = typeof options.root === 'string' && options.root !== '' ? resolve(options.root) : null
  const secret = options.secret ?? randomBytes(32)
  const shareHostFiles = options.shareHostFiles === true
  const safUriBase = typeof options.safUriBase === 'string' && options.safUriBase !== '' ? options.safUriBase.replace(/\/+$/, '') : null
  const spawnAdapter = typeof options.spawn === 'function' ? options.spawn : null
  const defaultWorkspaceId = typeof options.workspaceId === 'string' && options.workspaceId !== ''
    ? options.workspaceId
    : 'default'
  const observationPolicy = normalizeFsObservationPolicy(options.fsObservationPolicy)
  const observationSink = typeof options.observationSink === 'function' ? options.observationSink : null
  const descriptor = kind === 'poc'
    ? createPocProviderDescriptor({ migrationDueAt: options.migrationDueAt })
    : Object.freeze({
        provider: 'android',
        enforcement: 'platform-boundary',
        sandboxed: false,
        sandboxMounted: false,
        sandboxProviderState: options.sandboxPolicyOnly === false ? 'absent' : 'policy-only',
        permissionTier: 'admin',
        audit: false,
      })

  function requireRoot() {
    if (root === null) {
      throw providerError(SANDBOX_UNAVAILABLE, 'Android Provider 缺少执行世界根目录', {
        reason: 'missing-root',
      })
    }
    return root
  }

  async function resolvePathInternal(inputPath, opts = {}) {
    const realRoot = await realpath(requireRoot())
    const workspaceId = typeof opts.workspaceId === 'string' && opts.workspaceId !== ''
      ? opts.workspaceId
      : defaultWorkspaceId
    if (workspaceId === '') throw providerError('invalid-target-key', '缺少工作区标识', {})
    if (inputPath !== '' && (typeof inputPath !== 'string' || inputPath.includes('\0'))) {
      throw providerError('invalid-argument', '路径无效', {})
    }
    let base = realRoot
    if (opts.cwd !== undefined) {
      if (typeof opts.cwd !== 'string' || opts.cwd === '' || opts.cwd.includes('\0')) {
        throw providerError('invalid-argument', 'cwd 无效', {})
      }
      base = isAbsolute(opts.cwd) ? resolve(opts.cwd) : resolve(realRoot, opts.cwd)
      if (!insideRoot(realRoot, base)) {
        throw providerError('invalid-target-key', 'cwd 不在执行世界根内', {})
      }
    }
    const requested = inputPath === ''
      ? base
      : (isAbsolute(inputPath) ? resolve(inputPath) : resolve(base, inputPath))
    if (!insideRoot(realRoot, requested)) {
      throw providerError('invalid-target-key', '路径不在执行世界根内', {})
    }
    let realTarget = requested
    let exists = true
    try {
      realTarget = await realpath(requested)
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') {
        throw errnoFailure(error, '无法解析执行世界路径')
      }
      exists = false
      let cursor = requested
      const tail = []
      while (true) {
        const parent = dirname(cursor)
        tail.unshift(relative(parent, cursor))
        cursor = parent
        try {
          const realAncestor = await realpath(cursor)
          if (!insideRoot(realRoot, realAncestor)) {
            throw providerError('invalid-target-key', 'targetKey 指向工作区外', {})
          }
          realTarget = resolve(realAncestor, ...tail)
          break
        } catch (ancestorError) {
          if (ancestorError?.code === 'invalid-target-key') throw ancestorError
          if (ancestorError?.code !== 'ENOENT' && ancestorError?.code !== 'ENOTDIR') {
            throw errnoFailure(ancestorError, '无法解析执行世界路径')
          }
          if (parent === cursor) throw providerError('invalid-target-key', '路径不存在', {})
        }
      }
    }
    if (!insideRoot(realRoot, realTarget)) {
      throw providerError('invalid-target-key', 'targetKey 指向工作区外', {})
    }
    const rel = relative(realRoot, realTarget).split(sep).join('/')
    return {
      workspaceId,
      realRoot,
      realPath: realTarget,
      relativePath: rel,
      exists,
    }
  }

  async function resolveCoordinate(token, workspaceId) {
    if (typeof token === 'object' && token !== null && typeof token.targetKey === 'string') {
      token = token.targetKey
    }
    const coordinate = decryptCoordinate(secret, token)
    if (typeof workspaceId === 'string' && workspaceId !== '' && coordinate.workspaceId !== workspaceId) {
      throw providerError('invalid-target-key', 'targetKey 不属于这个工作区', {})
    }
    const resolved = await resolvePathInternal(coordinate.relativePath, {
      workspaceId: coordinate.workspaceId,
    })
    return { ...resolved, coordinate }
  }

  function workspaceFor(workspaceId) {
    return typeof workspaceId === 'string' && workspaceId !== '' ? workspaceId : defaultWorkspaceId
  }

  function keyOfTarget(target) {
    if (typeof target === 'string') return target
    if (target !== null && typeof target === 'object' && typeof target.targetKey === 'string') return target.targetKey
    throw providerError('invalid-target-key', 'targetKey 无效', {})
  }

  async function resolveTarget(target, workspaceId) {
    const resolved = await resolveCoordinate(target, workspaceId)
    return resolved
  }

  function emitObservation(operation, outcome) {
    if (observationPolicy.disabled) return
    if (observationSink === null) {
      throw providerError('invalid-fs-observation-sink', '启用观察策略需要只读诊断 sink', {})
    }
    emitFsObservation(observationPolicy, observationSink, { operation, outcome })
  }

  async function withObservation(operation, signal, fn) {
    if (signal?.aborted) throw fsFailure('FS_ABORTED', `${operation} aborted`, {})
    try {
      const out = await fn()
      emitObservation(operation, 'allowed')
      return out
    } catch (error) {
      emitObservation(operation, 'denied')
      throw error
    }
  }

  function normalizeText(content) {
    return String(content).replace(/\r\n/g, '\n')
  }

  function versionOfStat(info) {
    return versionOf(info)
  }

  async function requireRegularFile(target) {
    const resolved = await resolveTarget(target)
    if (!resolved.exists) throw fsFailure('FS_NOT_FOUND', '文件不存在', {})
    const info = await fsp.stat(resolved.realPath)
    if (!info.isFile()) throw fsFailure('FS_NOT_REGULAR_FILE', '不是普通文件', {})
    return { resolved, info }
  }

  function parentInsideRoot(resolved) {
    if (!insideRoot(resolved.realRoot, resolved.realPath)) {
      throw providerError('invalid-target-key', '路径不在执行世界根内', {})
    }
  }

  async function readTargetText(target) {
    const { resolved } = await requireRegularFile(target)
    const buffer = await fsp.readFile(resolved.realPath)
    if (buffer.includes(0)) throw fsFailure('FS_NOT_TEXT', '文件包含二进制内容', {})
    return { resolved, text: normalizeText(buffer.toString('utf8')) }
  }

  const fs = {
    encodeTargetKey(input) {
      if (!input || typeof input.workspaceId !== 'string' || input.workspaceId === '') {
        throw providerError('invalid-target-key', 'targetKey 需要 workspaceId', {})
      }
      const relativePath = safeRelativePath(input.path ?? '')
      if (relativePath === null) {
        throw providerError('invalid-target-key', 'targetKey 路径无效', {})
      }
      return encryptCoordinate(secret, { w: input.workspaceId, p: relativePath })
    },
    async resolve(pathValue, opts = {}) {
      const resolved = await resolvePathInternal(pathValue, {
        workspaceId: workspaceFor(opts.workspaceId),
        ...(opts.cwd === undefined ? {} : { cwd: opts.cwd }),
      })
      emitObservation('stat', 'allowed')
      return {
        targetKey: encryptCoordinate(secret, { w: resolved.workspaceId, p: resolved.relativePath }),
        displayPath: resolved.relativePath === '' ? '.' : resolved.relativePath,
      }
    },
    targetFromPath(pathValue, opts = {}) {
      const workspaceId = workspaceFor(opts.workspaceId)
      const relativePath = safeRelativePath(pathValue ?? '')
      if (relativePath === null) throw providerError('invalid-target-key', '路径无效', {})
      return {
        targetKey: encryptCoordinate(secret, { w: workspaceId, p: relativePath }),
        displayPath: relativePath === '' ? '.' : relativePath,
      }
    },
    async processPath(token, workspaceId) {
      return (await resolveCoordinate(token, workspaceId)).realPath
    },
    async processPathFromHostPath(hostPath) {
      if (!shareHostFiles) {
        throw providerError('host-path-unavailable', '当前执行世界不共享宿主文件路径', {})
      }
      if (typeof hostPath !== 'string' || !isAbsolute(hostPath)) {
        throw providerError('invalid-argument', 'hostPath 必须是绝对路径', {})
      }
      const realRoot = await realpath(requireRoot())
      const realTarget = await realpath(hostPath)
      if (!insideRoot(realRoot, realTarget)) {
        throw providerError('invalid-target-key', '路径不在工作区根内', {})
      }
      return realTarget
    },
    async fileUrl(token, workspaceId) {
      const resolved = await resolveCoordinate(token, workspaceId)
      return pathToFileURL(resolved.realPath).href
    },
    async safUri(token, workspaceId) {
      if (safUriBase === null) {
        throw providerError('saf-unavailable', '未接入 SAF 根 uri', {})
      }
      const resolved = await resolveCoordinate(token, workspaceId)
      const encoded = resolved.relativePath.split('/').filter(Boolean).map(encodeURIComponent).join('/')
      return encoded === '' ? safUriBase : `${safUriBase}/${encoded}`
    },
    async contains(parentToken, childToken, workspaceId) {
      const parent = await resolveCoordinate(parentToken, workspaceId)
      const child = await resolveCoordinate(childToken, workspaceId)
      return insideRoot(parent.realPath, child.realPath)
    },
    async containsResolvedPath(candidate) {
      const realRoot = await realpath(requireRoot())
      const realTarget = await realpath(candidate)
      return insideRoot(realRoot, realTarget)
    },
    async stat(target, signal) {
      return withObservation('stat', signal, async () => {
        const resolved = await resolveCoordinate(target)
        if (!resolved.exists) return undefined
        try {
          const info = await fsp.stat(resolved.realPath)
          return {
            version: versionOfStat(info),
            type: typeOf(info),
            ...(info.isFile() ? { size: info.size } : {}),
          }
        } catch (error) {
          if (error?.code === 'ENOENT') return undefined
          throw errnoFailure(error, '无法读取文件元数据')
        }
      })
    },
    async lstat(pathValue, opts = {}, signal) {
      return withObservation('stat', signal, async () => {
        const resolved = await resolvePathInternal(pathValue, {
          workspaceId: workspaceFor(opts.workspaceId),
          ...(opts.cwd === undefined ? {} : { cwd: opts.cwd }),
        })
        try {
          const info = await fsp.lstat(resolved.realPath)
          return {
            version: versionOfStat(info),
            type: typeOf(info),
            ...(info.isFile() ? { size: info.size } : {}),
          }
        } catch (error) {
          if (error?.code === 'ENOENT') return undefined
          throw errnoFailure(error, '无法读取路径元数据')
        }
      })
    },
    async readText(target, signal) {
      return withObservation('read', signal, async () => {
        const { text } = await readTargetText(target)
        return text
      })
    },
    async streamText(target, signal) {
      const { resolved } = await requireRegularFile(target)
      if (signal?.aborted) throw fsFailure('FS_ABORTED', 'read aborted', {})
      return (async function* stream() {
        const stream = createReadStream(resolved.realPath, signal ? { signal } : {})
        for await (const chunk of stream) yield Buffer.from(chunk).toString('utf8')
        emitObservation('read', 'allowed')
      })()
    },
    async readBytes(target, signal, maxBytes) {
      return withObservation('read', signal, async () => {
        const { resolved, info } = await requireRegularFile(target)
        if (typeof maxBytes === 'number' && info.size > maxBytes) {
          throw fsFailure('FS_TOO_LARGE', '文件超过读取上限', { size: info.size, maxBytes })
        }
        const buffer = await fsp.readFile(resolved.realPath, signal ? { signal } : undefined)
        return new Uint8Array(buffer)
      })
    },
    async readByteRange(target, range, signal) {
      return withObservation('read', signal, async () => {
        if (!range || !Number.isSafeInteger(range.offset) || !Number.isSafeInteger(range.length) || range.offset < 0 || range.length < 0) {
          throw providerError('invalid-argument', '范围无效', {})
        }
        const { resolved } = await requireRegularFile(target)
        if (range.length === 0) return new Uint8Array(0)
        const handle = await fsp.open(resolved.realPath, 'r')
        try {
          const buffer = Buffer.alloc(range.length)
          const { bytesRead } = await handle.read(buffer, 0, range.length, range.offset)
          return new Uint8Array(buffer.subarray(0, bytesRead))
        } finally {
          await handle.close().catch(() => {})
        }
      })
    },
    async listDir(target, signal) {
      return withObservation('list', signal, async () => {
        const resolved = await resolveTarget(target)
        if (!resolved.exists) throw fsFailure('FS_NOT_FOUND', '目录不存在', {})
        const info = await fsp.stat(resolved.realPath)
        if (!info.isDirectory()) throw fsFailure('FS_NOT_DIRECTORY', '不是目录', {})
        const entries = await fsp.readdir(resolved.realPath, { withFileTypes: true })
        entries.sort((a, b) => a.name.localeCompare(b.name))
        const children = []
        for (const entry of entries) {
          const childRel = resolved.relativePath === '' ? entry.name : `${resolved.relativePath}/${entry.name}`
          let childType = 'other'
          let childVersion
          let childSize
          try {
            const st = await fsp.lstat(resolve(resolved.realPath, entry.name))
            childType = st.isDirectory() ? 'directory' : st.isFile() ? 'file' : 'other'
            childVersion = versionOfStat(st)
            if (st.isFile()) childSize = st.size
          } catch {
            // An entry vanishing mid-list still yields a target without metadata.
          }
          children.push({
            name: entry.name,
            type: childType,
            target: {
              targetKey: encryptCoordinate(secret, { w: resolved.workspaceId, p: childRel }),
              displayPath: childRel,
            },
            ...(childVersion === undefined ? {} : { version: childVersion }),
            ...(childSize === undefined ? {} : { size: childSize }),
          })
        }
        return children
      })
    },
    async writeText(target, content, expected, signal, sandboxPolicy) {
      void sandboxPolicy
      return withObservation('write', signal, async () => {
        if (typeof content !== 'string') throw providerError('invalid-argument', 'writeText 需要字符串', {})
        const resolved = await resolveTarget(target)
        const after = normalizeText(content)
        let before = null
        let existed = false
        try {
          const current = await fsp.readFile(resolved.realPath)
          existed = true
          before = current.includes(0) ? null : normalizeText(current.toString('utf8'))
        } catch (error) {
          if (error?.code !== 'ENOENT') throw errnoFailure(error, '无法读取旧文件')
        }
        if (expected?.kind === 'createIfAbsent' && existed) {
          throw fsFailure('FS_NOT_OBSERVED', '目标已存在', {})
        }
        if (expected?.kind === 'replaceIfVersion') {
          if (!existed) throw fsFailure('FS_STALE_VERSION', '目标不存在或版本已变化', {})
          const st = await fsp.stat(resolved.realPath)
          if (versionOfStat(st) !== expected.version) {
            throw fsFailure('FS_STALE_VERSION', '文件版本已变化', {})
          }
        }
        parentInsideRoot(resolved)
        try {
          await fsp.mkdir(dirname(resolved.realPath), { recursive: true })
          await fsp.writeFile(resolved.realPath, after, 'utf8')
        } catch (error) {
          throw errnoFailure(error, '无法写入文件')
        }
        const st = await fsp.stat(resolved.realPath)
        return {
          operation: existed ? 'update' : 'create',
          version: versionOfStat(st),
          before,
          after,
        }
      })
    },
    async writeBytes(target, data, expected, signal, sandboxPolicy) {
      void sandboxPolicy
      return withObservation('write', signal, async () => {
        if (!(data instanceof Uint8Array)) throw providerError('invalid-argument', 'writeBytes 需要字节数据', {})
        const resolved = await resolveTarget(target)
        let existed = false
        try {
          await fsp.access(resolved.realPath)
          existed = true
        } catch {
          existed = false
        }
        if (expected?.kind === 'createIfAbsent' && existed) throw fsFailure('FS_NOT_OBSERVED', '目标已存在', {})
        if (expected?.kind === 'replaceIfVersion') {
          if (!existed) throw fsFailure('FS_STALE_VERSION', '目标不存在', {})
          const st = await fsp.stat(resolved.realPath)
          if (versionOfStat(st) !== expected.version) throw fsFailure('FS_STALE_VERSION', '文件版本已变化', {})
        }
        parentInsideRoot(resolved)
        try {
          await fsp.mkdir(dirname(resolved.realPath), { recursive: true })
          await fsp.writeFile(resolved.realPath, data)
        } catch (error) {
          throw errnoFailure(error, '无法写入文件字节')
        }
        const st = await fsp.stat(resolved.realPath)
        return { operation: existed ? 'update' : 'create', version: versionOfStat(st) }
      })
    },
    async editText(target, edit, expected, signal, sandboxPolicy) {
      void sandboxPolicy
      return withObservation('write', signal, async () => {
        if (!edit || typeof edit.oldString !== 'string' || edit.oldString === '' || typeof edit.newString !== 'string') {
          throw providerError('invalid-argument', 'editText 参数无效', {})
        }
        const { resolved, text: before } = await readTargetText(target)
        if (expected?.version !== undefined) {
          const st = await fsp.stat(resolved.realPath)
          if (versionOfStat(st) !== expected.version) throw fsFailure('FS_STALE_VERSION', '文件版本已变化', {})
        }
        const normalizedOld = normalizeText(edit.oldString)
        let matches = 0
        let cursor = 0
        while (true) {
          const found = before.indexOf(normalizedOld, cursor)
          if (found === -1) break
          matches += 1
          cursor = found + normalizedOld.length
          if (!edit.replaceAll && matches > 1) break
        }
        if (matches === 0) throw fsFailure('FS_EDIT_NOT_FOUND', '未找到要替换的文本', {})
        if (!edit.replaceAll && matches > 1) throw fsFailure('FS_AMBIGUOUS_EDIT', '匹配文本不唯一', { matches })
        const normalizedNew = normalizeText(edit.newString)
        const after = edit.replaceAll
          ? before.split(normalizedOld).join(normalizedNew)
          : before.replace(normalizedOld, normalizedNew)
        await fsp.writeFile(resolved.realPath, after, 'utf8')
        const st = await fsp.stat(resolved.realPath)
        return { version: versionOfStat(st), before, after }
      })
    },
    async patchText() {
      throw fsFailure('FS_IO_ERROR', 'patchText 未由安卓 Provider 实现', { operation: 'patch' })
    },
    async deleteFile(target, expected, signal) {
      return withObservation('write', signal, async () => {
        const { resolved, info } = await requireRegularFile(target)
        if (expected?.version !== undefined && versionOfStat(info) !== expected.version) {
          throw fsFailure('FS_STALE_VERSION', '文件版本已变化', {})
        }
        let before = null
        try {
          const current = await fsp.readFile(resolved.realPath)
          if (!current.includes(0)) before = normalizeText(current.toString('utf8'))
        } catch {
          before = null
        }
        await fsp.unlink(resolved.realPath)
        return { before }
      })
    },
    async moveFile(source, destination, options = {}, signal) {
      if (keyOfTarget(source) === keyOfTarget(destination)) throw fsFailure('FS_SAME_TARGET', '源与目标相同', {})
      const from = await requireRegularFile(source)
      const to = await resolveTarget(destination)
      if (options.expectedSource?.version !== undefined && versionOfStat(from.info) !== options.expectedSource.version) {
        throw fsFailure('FS_STALE_VERSION', '源文件版本已变化', {})
      }
      const before = await readTargetText(source).then(({ text }) => text)
      void to
      const written = await fs.writeText(destination, before, options.expectedDestination, signal)
      try {
        await fsp.unlink(from.resolved.realPath)
        return { sourceBefore: before, destination: written, sourceDeleted: true }
      } catch (error) {
        return {
          sourceBefore: before,
          destination: written,
          sourceDeleted: false,
          sourceFailure: { code: 'FS_IO_ERROR', message: error instanceof Error ? error.message : 'source removal failed' },
        }
      }
    },
  }

  async function validateSpawnSpec(spec) {
    if (spawnAdapter === null) {
      throw providerError(SANDBOX_UNAVAILABLE, 'Android subprocess Provider 未接入', {
        provider: kind,
        reason: 'spawn-adapter-missing',
      })
    }
    if (!spec || !Array.isArray(spec.argv) || spec.argv.length === 0) {
      throw providerError('invalid-argument', 'argv 必须是非空数组', {})
    }
    if (typeof spec.cwd !== 'string' || !isAbsolute(spec.cwd)) {
      throw providerError('invalid-argument', 'cwd 必须是 Provider 解析后的绝对路径', {})
    }
    const allowed = await fs.containsResolvedPath(spec.cwd)
    if (!allowed) throw providerError('invalid-argument', 'cwd 不在执行世界根内', {})
  }

  function normalizeHandle(child, spec) {
    const cleanup = []
    let terminated = false
    const terminate = () => {
      if (terminated) return
      terminated = true
      try {
        if (typeof child?.terminate === 'function') void child.terminate()
        else if (typeof child?.kill === 'function') child.kill(spec?.graceMs ? undefined : 'SIGTERM')
      } catch {
        // Termination is best effort on an already closed process.
      }
    }
    if (spec?.signal) {
      const onAbort = () => terminate()
      if (spec.signal.aborted) onAbort()
      else {
        spec.signal.addEventListener('abort', onAbort, { once: true })
        cleanup.push(() => spec.signal.removeEventListener('abort', onAbort))
      }
    }
    let done
    if (child && typeof child.then !== 'function' && child.done && typeof child.done.then === 'function') {
      done = Promise.resolve(child.done).then((outcome) => {
        for (const fn of cleanup) fn()
        if (outcome && typeof outcome === 'object' && 'exitCode' in outcome) return outcome
        return { exitCode: typeof outcome?.exitCode === 'number' ? outcome.exitCode : 0, signal: outcome?.signal ?? null }
      })
    } else if (child && typeof child.on === 'function') {
      done = new Promise((resolveDone, rejectDone) => {
        let settled = false
        const settle = (outcome) => {
          if (settled) return
          settled = true
          for (const fn of cleanup) fn()
          resolveDone(outcome)
        }
        child.once('error', (error) => {
          if (settled) return
          settled = true
          for (const fn of cleanup) fn()
          rejectDone(errnoFailure(error, '子进程启动失败'))
        })
        child.once('exit', (exitCode, signal) => settle({ exitCode: exitCode ?? null, signal: signal ?? null }))
        child.once('close', (exitCode, signal) => settle({ exitCode: exitCode ?? null, signal: signal ?? null }))
      })
    } else {
      done = Promise.resolve({ exitCode: 0, signal: null })
    }
    const handle = {
      stdin: child?.stdin,
      stdout: child?.stdout,
      stderr: child?.stderr,
      control: child?.control,
      collected: child?.collected ?? {},
      done,
      terminate,
      waitForExit: async (signal) => {
        if (signal?.aborted) return false
        await done.catch(() => {})
        return true
      },
    }
    return handle
  }

  async function spawnProcess(spec) {
    await validateSpawnSpec(spec)
    // Arguments / result / meta pass through unchanged (contract 7).
    const child = await spawnAdapter({ ...spec })
    return normalizeHandle(child, spec)
  }

  async function spawnTerminal(spec) {
    await validateSpawnSpec(spec)
    // Arguments / result / meta pass through unchanged (contract 7).
    return spawnAdapter({ ...spec })
  }

  async function resolveExecutable(command, env, signal) {
    if (signal?.aborted) throw providerError('SUBPROCESS_ABORTED', 'executable lookup aborted', {})
    if (typeof command !== 'string' || command === '') {
      throw providerError('invalid-argument', 'command 必须是非空字符串', {})
    }
    const checkExecutable = async (candidate) => {
      try {
        const info = await fsp.stat(candidate)
        if (!info.isFile()) return null
        await fsp.access(candidate, fsConstants.X_OK)
        return await realpath(candidate)
      } catch {
        return null
      }
    }
    if (isAbsolute(command)) {
      const found = await checkExecutable(command)
      if (found === null) throw providerError('SUBPROCESS_EXECUTABLE_NOT_FOUND', '可执行文件不存在或不可执行', { command })
      return found
    }
    if (command.includes('/') || command.includes('\\')) {
      throw providerError('invalid-argument', '相对路径可执行文件不允许解析', { command })
    }
    const pathValue = env?.PATH ?? (env && Object.keys(env).some((key) => key.toUpperCase() === 'PATH')
      ? env[Object.keys(env).find((key) => key.toUpperCase() === 'PATH')]
      : process.env.PATH) ?? ''
    for (const directory of String(pathValue).split(delimiter).filter(Boolean)) {
      const found = await checkExecutable(resolve(directory, command))
      if (found !== null) return found
    }
    throw providerError('SUBPROCESS_EXECUTABLE_NOT_FOUND', 'PATH 中找不到可执行文件', { command })
  }

  async function terminalEnvironment(signal) {
    if (signal?.aborted) throw providerError('SUBPROCESS_ABORTED', 'terminal environment aborted', {})
    const windows = process.platform === 'win32'
    return {
      platform: windows ? 'windows' : 'posix',
      defaultShell: windows
        ? (process.env.ComSpec ?? 'cmd.exe')
        : (existsSync('/system/bin/sh') ? '/system/bin/sh' : '/bin/sh'),
    }
  }

  const subprocess = {
    spawn: spawnProcess,
    spawnTerminal,
    resolveExecutable,
    terminalEnvironment,
  }

  const group = {
    root,
    descriptor,
    targetKeys: {
      encode: (input) => fs.encodeTargetKey(input),
    },
    fs,
    subprocess,
    sandbox: {
      mounted: false,
      policyOnly: descriptor.sandboxProviderState === 'policy-only',
    },
  }
  return Object.freeze(group)
}

/**
 * Mount the Android Provider group as `ctx.fs` and `ctx.subprocess` on a
 * Cordis context. `ctx.sandbox` is intentionally never provided. Returns a
 * disposer when the host supports provided-service disposal.
 */
export function createAndroidProviderPlugin(group, options = {}) {
  if (!group || typeof group.fs !== 'object' || typeof group.subprocess !== 'object') {
    throw providerError('invalid-argument', 'Android Provider 组无效', {})
  }
  return {
    name: options.name ?? 'dsh-android-provider',
    apply(ctx) {
      if (!ctx || typeof ctx !== 'object') throw providerError('invalid-argument', 'Cordis context 无效', {})
      const reflect = ctx.reflect && typeof ctx.reflect.provide === 'function' ? ctx.reflect : null
      const provide = reflect
        ? (name, value) => reflect.provide(name, value)
        : typeof ctx.provide === 'function'
          ? (name, value) => ctx.provide(name, value)
          : null
      if (!provide) throw providerError('invalid-argument', 'Cordis context 不支持 provide', {})
      const disposers = [
        provide('fs', group.fs),
        provide('subprocess', group.subprocess),
      ].filter((value) => typeof value === 'function')
      return () => {
        for (const dispose of disposers.reverse()) dispose()
      }
    },
  }
}

