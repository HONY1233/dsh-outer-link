#!/usr/bin/env node
/**
 * E2EE stability probe for the v2 mobile gateway.
 *
 *   tools/stability_probe.mjs check  [--base URL] [--creds FILE] [--timeout-ms 5000] [--json]
 *   tools/stability_probe.mjs watch  [--base URL] [--creds FILE] [--duration 30] [--interval 500] [--timeout-ms 5000] [--json]
 *   tools/stability_probe.mjs stream --session ses_… [--base URL] [--creds FILE] [--duration 30] [--reconnect] [--timeout-ms 10000] [--json]
 *
 * Uses the same device credentials file written by `tools/pair.mjs claim`
 * (default `/tmp/dsh-mobile-pair.json`). Credentials are never printed.
 * All probe requests are signed and sealed with the v2 E2EE envelope; TLS
 * verification is left to Node's default trust store (never disable it).
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'

import e2ee from '../host-plugin/src/vendor/e2ee.cjs'

const DEFAULT_CREDS = '/tmp/dsh-mobile-pair.json'
const BASE_PATH = '/api/mobile/v2'
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000, 10000]

/** Parse `--key value` and `--flag` arguments. */
function parseArgs(argv) {
  const out = { _: [] }
  const set = (key, value) => {
    if (out[key] === undefined) out[key] = value
    else if (Array.isArray(out[key])) out[key].push(value)
    else out[key] = [out[key], value]
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        set(key, next)
        i += 1
      } else {
        set(key, true)
      }
    } else {
      out._.push(token)
    }
  }
  return out
}

/** Load saved credentials; `--base` overrides the saved URL. */
function loadCreds(options) {
  const path = options.creds ?? DEFAULT_CREDS
  const creds = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof options.base === 'string') creds.base = options.base
  if (typeof creds.base !== 'string' || creds.base === '') {
    throw new Error('credentials file has no base URL; pass --base')
  }
  creds.base = creds.base.replace(/\/+$/, '')
  return creds
}

/** Build signed headers and sealed body for one authenticated request. */
function sign(creds, method, target, body) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(creds.deviceKey, 'base64url'))
  const at = target.indexOf('?')
  const path = at >= 0 ? target.slice(0, at) : target
  const query = at >= 0 ? target.slice(at) : ''
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  let wire = Buffer.alloc(0)
  if (body !== undefined) {
    const sealed = e2ee.seal(keys.up, Buffer.from(JSON.stringify(body), 'utf8'), e2ee.upAad(method, path))
    wire = Buffer.from(JSON.stringify({ v: 2, c: sealed.toString('base64') }), 'utf8')
  }
  const canonical = e2ee.canonicalString({ method, path, query, ts, nonce, bodyBytes: wire })
  return {
    keys,
    ts,
    nonce,
    wire,
    path,
    headers: {
      'content-type': 'application/json',
      'x-dsh-key-id': creds.keyId,
      'x-dsh-ts': String(ts),
      'x-dsh-nonce': nonce,
      'x-dsh-sig': e2ee.sign(keys.sig, canonical),
      'x-dsh-device-credential': creds.credential,
    },
  }
}

/** Extract the logical JSON envelope and decrypt a sealed response body. */
function openResponse(signed, method, text) {
  const envelope = JSON.parse(text)
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  return JSON.parse(e2ee.open(signed.keys.down, sealed, e2ee.downAad(method, signed.path, signed.ts, signed.nonce)).toString('utf8'))
}

/** Error carrying HTTP status and contract error code (no secrets). */
class ProbeError extends Error {
  constructor(message, status, code) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** Public GET with a timeout. */
async function publicGet(base, target, timeoutMs) {
  const started = performance.now()
  const response = await fetch(base + target, { signal: AbortSignal.timeout(timeoutMs) })
  const text = await response.text()
  const ms = Math.max(1, performance.now() - started)
  let body
  try {
    body = JSON.parse(text)
  } catch {
    body = undefined
  }
  if (!response.ok) {
    throw new ProbeError(`HTTP ${response.status}`, response.status, body?.error?.code)
  }
  return { body, ms }
}

/** Authenticated signed + sealed request with a timeout. */
async function authed(creds, method, target, timeoutMs, body) {
  const signed = sign(creds, method, target, body)
  const started = performance.now()
  const response = await fetch(creds.base + target, {
    method,
    headers: signed.headers,
    signal: AbortSignal.timeout(timeoutMs),
    ...(signed.wire.length === 0 ? {} : { body: signed.wire }),
  })
  const text = await response.text()
  const ms = Math.max(1, performance.now() - started)
  if (!response.ok) {
    let code
    try {
      code = JSON.parse(text)?.error?.code
    } catch {
      code = undefined
    }
    throw new ProbeError(`HTTP ${response.status}${code ? ` (${code})` : ''}`, response.status, code)
  }
  let bodyJson
  try {
    bodyJson = openResponse(signed, method, text)
  } catch (error) {
    throw new ProbeError(`response decrypt failed: ${error instanceof Error ? error.message : 'unknown'}`, response.status, 'decrypt-failed')
  }
  return { body: bodyJson, ms }
}

/** Map an authentication failure to a conservative peerState. */
function peerStateFor(error) {
  if (!error) return 'valid'
  if (error.status === 401) {
    if (error.code === 'clock-skew') return 'expiring'
    return 'revoked'
  }
  return 'none'
}

/** Run one health + capabilities + authenticated connection sample. */
async function sampleOnce(creds, timeoutMs, includeCapabilities) {
  const started = performance.now()
  const sample = {
    atMs: 0,
    state: 'offline',
    peerState: 'none',
    healthMs: null,
    authMs: null,
    healthOk: false,
    authOk: false,
    authenticatedPath: null,
    error: null,
  }
  let healthBody
  try {
    const health = await publicGet(creds.base, `${BASE_PATH}/health`, timeoutMs)
    healthBody = health.body
    sample.healthMs = Math.round(health.ms)
    sample.healthOk = health.body?.ok === true
  } catch (error) {
    sample.error = error instanceof Error ? error.message : String(error)
  }

  if (includeCapabilities) {
    try {
      const capabilities = await publicGet(creds.base, `${BASE_PATH}/capabilities`, timeoutMs)
      sample.capabilities = capabilities.body
    } catch {
      // Capabilities are informational for the probe; failure is already
      // visible through health/auth.
    }
  }

  if (sample.healthOk) {
    try {
      try {
        const result = await authed(creds, 'GET', `${BASE_PATH}/connection`, timeoutMs)
        sample.authMs = Math.round(result.ms)
        sample.authOk = true
        sample.authenticatedPath = 'connection'
        sample.connection = result.body
      } catch (error) {
        if (error instanceof ProbeError && error.status === 404) {
          // Older hosts have no /connection probe: fall back to /sessions.
          const result = await authed(creds, 'GET', `${BASE_PATH}/sessions`, timeoutMs)
          sample.authMs = Math.round(result.ms)
          sample.authOk = true
          sample.authenticatedPath = 'sessions'
          sample.connection = { ok: result.body?.ok === true }
        } else {
          throw error
        }
      }
    } catch (error) {
      sample.error = error instanceof Error ? error.message : String(error)
      sample.authErrorStatus = error instanceof ProbeError ? error.status : null
      sample.authErrorCode = error instanceof ProbeError ? error.code : null
    }
  }

  sample.peerState = sample.authOk ? 'valid' : peerStateFor(
    sample.authErrorStatus !== null && sample.authErrorStatus !== undefined
      ? { status: sample.authErrorStatus, code: sample.authErrorCode }
      : null,
  )
  sample.state = sample.authOk ? 'connected' : sample.healthOk ? 'recovering' : 'offline'
  if (healthBody && typeof healthBody.time === 'number') {
    sample.clockOffsetMs = healthBody.time - Date.now()
  }
  sample.atMs = Math.round(performance.now() - started)
  return sample
}

/** Summarize a watch run (fields shared with stability_matrix.sh). */
function summarizeWatch(samples, startedAt, capabilities) {
  const last = samples[samples.length - 1]
  const successes = samples.filter((item) => item.state === 'connected')
  const failures = samples.filter((item) => item.state !== 'connected')
  const latencies = successes.map((item) => item.authMs).filter((value) => typeof value === 'number')
  const sorted = [...latencies].sort((a, b) => a - b)
  const median = sorted.length === 0
    ? null
    : (sorted.length % 2 === 1
      ? sorted[(sorted.length - 1) / 2]
      : Math.round((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2))
  let firstFailureAtMs = null
  let recoveryMs = null
  let firstFailureIndex = -1
  for (let i = 0; i < samples.length; i += 1) {
    if (samples[i].state !== 'connected') {
      firstFailureAtMs = samples[i].atMs
      firstFailureIndex = i
      break
    }
  }
  if (firstFailureIndex >= 0) {
    for (let i = firstFailureIndex + 1; i < samples.length; i += 1) {
      if (samples[i].state === 'connected') {
        recoveryMs = samples[i].atMs - firstFailureAtMs
        break
      }
    }
  }
  const phaseTrace = samples.map((item) => ({
    atMs: item.atMs,
    phase: item.state,
    ...(item.error ? { error: item.error } : {}),
  }))
  const peerStateTrace = []
  let previousPeer = null
  for (const item of samples) {
    if (item.peerState !== previousPeer) {
      peerStateTrace.push({ atMs: item.atMs, peerState: item.peerState })
      previousPeer = item.peerState
    }
  }
  const ok = samples.length > 0 && last.state === 'connected'
  return {
    mode: 'watch',
    ok,
    base: capabilities?.base ?? undefined,
    proto: capabilities?.capabilities?.proto ?? null,
    contract: capabilities?.capabilities?.contract ?? null,
    features: capabilities?.capabilities?.features ?? [],
    instanceId: capabilities?.capabilities?.host?.instanceId ?? null,
    clockOffsetMs: last.clockOffsetMs ?? null,
    durationMs: Math.round(performance.now() - startedAt),
    samples: samples.length,
    successes: successes.length,
    failures: failures.length,
    baselineMs: successes.length > 0 ? successes[0].authMs : null,
    medianMs: median,
    latencyMs: {
      min: sorted.length > 0 ? sorted[0] : null,
      median,
      max: sorted.length > 0 ? sorted[sorted.length - 1] : null,
    },
    firstFailureAtMs,
    recoveryMs,
    firstRetryMs: recoveryMs,
    phaseTrace,
    peerStateTrace,
    cursorStateTrace: [],
    duplicateEvents: 0,
    duplicateApprovals: 0,
    generation: null,
    trace: samples.map((item) => ({
      atMs: item.atMs,
      state: item.state,
      peerState: item.peerState,
      healthMs: item.healthMs,
      authMs: item.authMs,
      ...(item.error ? { error: item.error } : {}),
    })),
    ...(last.error ? { error: last.error } : {}),
  }
}

/** One-shot check. */
async function commandCheck(options) {
  const creds = loadCreds(options)
  const timeoutMs = Number(options['timeout-ms'] ?? 5000)
  const sample = await sampleOnce(creds, timeoutMs, true)
  const capabilities = sample.capabilities ?? null
  const connection = sample.connection ?? null
  const result = {
    mode: 'check',
    ok: sample.healthOk && sample.authOk,
    base: creds.base,
    healthOk: sample.healthOk,
    authOk: sample.authOk,
    state: sample.state,
    peerState: sample.peerState,
    authenticatedPath: sample.authenticatedPath,
    healthMs: sample.healthMs,
    authMs: sample.authMs,
    clockOffsetMs: sample.clockOffsetMs ?? null,
    proto: capabilities?.proto ?? null,
    contract: capabilities?.contract ?? connection?.contract ?? null,
    instanceId: capabilities?.host?.instanceId ?? null,
    features: capabilities?.features ?? [],
    scope: connection?.scope ?? null,
    serverTime: connection?.serverTime ?? null,
    ...(sample.error ? { error: sample.error } : {}),
  }
  console.log(JSON.stringify(result, null, 2))
  process.exit(result.ok ? 0 : 1)
}

/** Periodic authenticated probe run. */
async function commandWatch(options) {
  const creds = loadCreds(options)
  const durationSec = Math.max(0.5, Number(options.duration ?? 30))
  const intervalMs = Math.max(50, Number(options.interval ?? 1000))
  const timeoutMs = Number(options['timeout-ms'] ?? 5000)
  const startedAt = performance.now()
  const endAt = startedAt + durationSec * 1000
  const samples = []
  let capabilities = null
  let first = true
  while (true) {
    const sample = await sampleOnce(creds, timeoutMs, first)
    first = false
    if (sample.capabilities) {
      capabilities = { base: creds.base, capabilities: sample.capabilities }
      delete sample.capabilities
    }
    sample.atMs = Math.round(performance.now() - startedAt)
    samples.push(sample)
    const now = performance.now()
    if (now >= endAt) break
    const wait = Math.min(intervalMs, endAt - now)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  }
  const result = summarizeWatch(samples, startedAt, capabilities)
  result.base = creds.base
  console.log(JSON.stringify(result, null, 2))
  process.exit(result.ok ? 0 : 1)
}

/** Read one SSE connection and fold events until aborted or closed. */
async function runStreamConnection(creds, session, timeoutMs, deadline, state) {
  const afterQuery = state.lastSeq === null ? '' : `?after=${encodeURIComponent(String(state.lastSeq))}`
  const target = `${BASE_PATH}/sessions/${encodeURIComponent(session)}/stream${afterQuery}`
  const signed = sign(creds, 'GET', target)
  const controller = new AbortController()
  const remaining = Math.max(1, deadline - performance.now())
  const connectTimer = setTimeout(() => controller.abort(), Math.min(timeoutMs, remaining))
  const durationTimer = setTimeout(() => controller.abort(), remaining)
  let response
  try {
    const headers = { ...signed.headers }
    if (state.lastSeq !== null) headers['Last-Event-ID'] = String(state.lastSeq)
    response = await fetch(creds.base + target, {
      method: 'GET',
      headers,
      signal: controller.signal,
    })
    clearTimeout(connectTimer)
    if (!response.ok) {
      const text = await response.text()
      let code
      try {
        code = JSON.parse(text)?.error?.code
      } catch {
        code = undefined
      }
      throw new ProbeError(`HTTP ${response.status}${code ? ` (${code})` : ''}`, response.status, code)
    }
  } catch (error) {
    clearTimeout(connectTimer)
    clearTimeout(durationTimer)
    throw error
  }

  state.connections += 1
  const connectedAt = performance.now()
  const at = () => Math.round(performance.now() - state.startedAt)
  state.phaseTrace.push({ atMs: at(), phase: 'connected' })
  if (state.connections > 1) {
    state.cursorStateTrace.push({ atMs: at(), state: state.lastSeq === null ? 'stale' : 'buffered' })
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let frameSeq = 0
  let baselineSeen = false
  let closedReason = 'eof'
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let split
      while ((split = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, split)
        buffer = buffer.slice(split + 2)
        const dataLines = chunk.split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.replace(/^data:\s?/, ''))
        if (dataLines.length === 0) continue
        const data = dataLines.join('\n')
        frameSeq += 1
        let envelope
        try {
          envelope = JSON.parse(data)
        } catch {
          state.protocolErrors += 1
          continue
        }
        let frame
        try {
          const sealed = Buffer.concat([
            Buffer.from(envelope.n, 'base64url'),
            Buffer.from(envelope.c, 'base64'),
          ])
          const plain = e2ee.open(
            signed.keys.down,
            sealed,
            e2ee.sseAad(signed.path, signed.ts, signed.nonce, frameSeq),
          )
          frame = JSON.parse(plain.toString('utf8'))
        } catch {
          state.decryptErrors += 1
          continue
        }
        state.frames += 1
        const type = typeof frame.type === 'string' ? frame.type : 'unknown'
        if (type === 'baseline') {
          state.baselines += 1
          if (!baselineSeen && state.baselineMs === null) {
            state.baselineMs = Math.round(performance.now() - connectedAt)
          }
          baselineSeen = true
          const data = frame.data ?? {}
          if (typeof data.lastSeq === 'number') state.lastSeq = Math.max(state.lastSeq ?? 0, data.lastSeq)
          else if (typeof frame.seq === 'number') state.lastSeq = Math.max(state.lastSeq ?? 0, frame.seq)
          if (typeof data.generation === 'string') {
            if (state.generation !== data.generation) {
              state.generationTrace.push({ atMs: at(), generation: data.generation })
              state.generation = data.generation
            }
          }
          state.cursorStateTrace.push({ atMs: at(), state: 'fresh', seq: state.lastSeq })
          continue
        }
        if (type === 'session/heartbeat') {
          state.heartbeats += 1
          continue
        }
        state.events += 1
        if (typeof frame.seq === 'number') state.lastSeq = Math.max(state.lastSeq ?? 0, frame.seq)
        const identity = frame.data && typeof frame.data === 'object'
          ? (frame.data.requestId ?? frame.data.rpcId ?? frame.data.clientMessageId ?? frame.data.id ?? JSON.stringify(frame.data))
          : ''
        const key = `${type}|${frame.seq ?? ''}|${identity}`
        if (state.eventKeys.has(key)) {
          state.duplicateEvents += 1
        } else {
          state.eventKeys.add(key)
        }
        if (/approval|question/i.test(type)) {
          if (state.approvalKeys.has(key)) state.duplicateApprovals += 1
          else state.approvalKeys.add(key)
        }
        if (type === 'error' && frame.data?.code) state.lastStreamError = String(frame.data.code)
      }
    }
    if (performance.now() >= deadline - 50) closedReason = 'duration'
  } catch (error) {
    if (error?.name === 'AbortError') {
      closedReason = performance.now() >= deadline - 50 ? 'duration' : 'timeout'
    } else {
      closedReason = error instanceof Error ? error.message : String(error)
    }
  } finally {
    clearTimeout(durationTimer)
    try {
      await reader.cancel()
    } catch {
      // Already closed.
    }
    controller.abort()
  }
  state.phaseTrace.push({
    atMs: at(),
    phase: closedReason === 'duration' ? 'offline' : 'recovering',
    ...(closedReason === 'duration' ? {} : { reason: closedReason }),
  })
  return closedReason
}

/** Open a session stream, optionally reconnect with backoff, and summarize. */
async function commandStream(options) {
  const creds = loadCreds(options)
  if (typeof options.session !== 'string' || options.session === '') throw new Error('--session is required')
  const durationSec = Math.max(0.5, Number(options.duration ?? 30))
  const timeoutMs = Number(options['timeout-ms'] ?? 10000)
  const reconnect = options.reconnect === true
  const startedAt = performance.now()
  const deadline = startedAt + durationSec * 1000
  const state = {
    startedAt,
    connections: 0,
    frames: 0,
    events: 0,
    heartbeats: 0,
    baselines: 0,
    protocolErrors: 0,
    decryptErrors: 0,
    duplicateEvents: 0,
    duplicateApprovals: 0,
    baselineMs: null,
    firstRetryMs: null,
    lastSeq: null,
    generation: null,
    generationTrace: [],
    phaseTrace: [{ atMs: 0, phase: 'connecting' }],
    peerStateTrace: [],
    cursorStateTrace: [],
    eventKeys: new Set(),
    approvalKeys: new Set(),
    lastError: null,
    lastStreamError: null,
  }

  let attempt = 0
  let firstFailureAtMs = null
  while (true) {
    const remaining = deadline - performance.now()
    if (remaining <= 0) break
    let reason = 'duration'
    try {
      reason = await runStreamConnection(creds, options.session, timeoutMs, deadline, state)
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error)
      state.lastError = reason
      const status = error instanceof ProbeError ? error.status : null
      const code = error instanceof ProbeError ? error.code : null
      state.phaseTrace.push({ atMs: Math.round(performance.now() - startedAt), phase: 'offline', reason })
      if (status === 401) {
        state.peerStateTrace.push({
          atMs: Math.round(performance.now() - startedAt),
          peerState: code === 'clock-skew' ? 'expiring' : 'revoked',
        })
      }
    }
    if (state.peerStateTrace.length === 0 && state.baselines > 0) {
      state.peerStateTrace.push({ atMs: Math.round(performance.now() - startedAt), peerState: 'valid' })
    }
    if (reason === 'duration') break
    if (!reconnect) break
    if (firstFailureAtMs === null) firstFailureAtMs = Math.round(performance.now() - startedAt)
    if (performance.now() >= deadline) break
    const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]
    state.phaseTrace.push({ atMs: Math.round(performance.now() - startedAt), phase: 'recovering', retryInMs: delay })
    const wait = Math.min(delay, deadline - performance.now())
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    if (state.firstRetryMs === null) {
      state.firstRetryMs = Math.round(performance.now() - startedAt - firstFailureAtMs)
    }
    attempt += 1
  }

  const ok = state.baselines > 0 && state.decryptErrors === 0 && state.protocolErrors === 0
  const result = {
    mode: 'stream',
    ok,
    base: creds.base,
    sessionId: options.session,
    durationMs: Math.round(performance.now() - startedAt),
    connections: state.connections,
    frames: state.frames,
    events: state.events,
    heartbeats: state.heartbeats,
    baselines: state.baselines,
    decryptErrors: state.decryptErrors,
    protocolErrors: state.protocolErrors,
    firstRetryMs: state.firstRetryMs,
    baselineMs: state.baselineMs,
    cursorStateTrace: state.cursorStateTrace,
    phaseTrace: state.phaseTrace,
    peerStateTrace: state.peerStateTrace,
    duplicateEvents: state.duplicateEvents,
    duplicateApprovals: state.duplicateApprovals,
    generation: state.generation,
    generationTrace: state.generationTrace,
    lastSeq: state.lastSeq,
    ...(!ok && state.lastError ? { error: state.lastError } : {}),
    ...(state.lastStreamError ? { streamError: state.lastStreamError } : {}),
  }
  console.log(JSON.stringify(result, null, 2))
  process.exit(ok ? 0 : 1)
}

const options = parseArgs(process.argv.slice(2))
const command = options._[0]
try {
  switch (command) {
    case 'check': await commandCheck(options); break
    case 'watch': await commandWatch(options); break
    case 'stream': await commandStream(options); break
    default:
      console.error('usage: tools/stability_probe.mjs check|watch|stream [options]')
      process.exit(2)
  }
} catch (error) {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
