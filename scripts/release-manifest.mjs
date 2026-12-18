#!/usr/bin/env node
/**
 * Release manifest and release-train verification CLI (M6-01/02/03/08).
 *
 *   node scripts/release-manifest.mjs compute-release-id --file manifest.json [--require-computed-id]
 *   node scripts/release-manifest.mjs verify-manifest --file manifest.json [--previous FILE]
 *        [--apk-version NAME] [--require-computed-id]
 *   node scripts/release-manifest.mjs verify-triple --file manifest.json
 *        --capabilities FILE [--engine FILE]
 *   node scripts/release-manifest.mjs lifecycle --release-ids R1,R2,... --deprecated-in R1
 *        [--removed-in R3]
 *   node scripts/release-manifest.mjs rollback --signals FILE
 *        [--baseline-unauthorized-rate N]
 *   node scripts/release-manifest.mjs skew --app-peer-version V --host-peer-range RANGE
 *        [--exact-peers V]
 *
 * Output is JSON with only decision fields; manifests, credentials and
 * capabilities payloads are never echoed. Invalid input exits non-zero.
 */
import { readFileSync } from 'node:fs'

import { validateManifest } from '../lib/mobile-v1/release-manifest.js'
import {
  checkDeprecatedFieldLifecycle,
  checkReleaseImmutability,
  computeReleaseId,
  createRollbackMonitor,
  evaluatePeerSkew,
  verifyTriple,
} from '../lib/mobile-v1/release-train.js'

const VALUE_OPTIONS = new Set([
  'file', 'previous', 'apk-version', 'capabilities', 'engine',
  'release-ids', 'deprecated-in', 'removed-in', 'signals',
  'baseline-unauthorized-rate', 'app-peer-version', 'host-peer-range', 'exact-peers',
])
const FLAG_OPTIONS = new Set(['require-computed-id'])

function writeJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

function usage() {
  process.stderr.write('{"ok":false,"error":{"code":"usage"}}\n')
  process.exitCode = 2
}

function parseOptions(argv) {
  const options = {}
  const flags = new Set()
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) return null
    const body = arg.slice(2)
    const equals = body.indexOf('=')
    if (equals !== -1) {
      const name = body.slice(0, equals)
      if (FLAG_OPTIONS.has(name)) {
        if (body.slice(equals + 1) !== 'true' && body.slice(equals + 1) !== '1') return null
        flags.add(name)
      } else if (VALUE_OPTIONS.has(name)) {
        options[name] = body.slice(equals + 1)
      } else {
        return null
      }
      continue
    }
    if (FLAG_OPTIONS.has(body)) {
      flags.add(body)
      continue
    }
    if (!VALUE_OPTIONS.has(body)) return null
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) return null
    options[body] = value
    index += 1
  }
  return { options, flags }
}

function onlyOptions(parsed, allowedValues, allowedFlags = []) {
  const valueSet = new Set(allowedValues)
  const flagSet = new Set(allowedFlags)
  if (Object.keys(parsed.options).some((name) => !valueSet.has(name))) return false
  if ([...parsed.flags].some((name) => !flagSet.has(name))) return false
  return true
}

function readJsonFile(path, code) {
  if (typeof path !== 'string' || path === '') throw { code }
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    throw { code: `${code}-read-failed` }
  }
  try {
    return JSON.parse(raw)
  } catch {
    throw { code: `${code}-json-invalid` }
  }
}

function validationError(code, error) {
  return {
    ok: false,
    error: {
      code,
      ...(error instanceof Error && error.message ? { message: error.message } : {}),
    },
  }
}

function run() {
  const argv = process.argv.slice(2)
  const command = argv[0]
  if (!command) {
    usage()
    return
  }
  const parsed = parseOptions(argv)
  if (parsed === null) {
    usage()
    return
  }
  const { options, flags } = parsed
  const requireComputed = flags.has('require-computed-id')

  try {
    if (command === 'compute-release-id') {
      if (!onlyOptions(parsed, ['file'], ['require-computed-id']) || !options.file) {
        usage()
        return
      }
      const manifest = validateManifest(readJsonFile(options.file, 'manifest'))
      const computedReleaseId = computeReleaseId(manifest)
      const matchesComputedId = manifest.releaseId === computedReleaseId
      const ok = !requireComputed || matchesComputedId
      writeJson({ ok, releaseId: manifest.releaseId, computedReleaseId, matchesComputedId })
      if (!ok) process.exitCode = 1
      return
    }

    if (command === 'verify-manifest') {
      if (!onlyOptions(parsed, ['file', 'previous', 'apk-version'], ['require-computed-id']) || !options.file) {
        usage()
        return
      }
      const manifest = validateManifest(readJsonFile(options.file, 'manifest'))
      const computedReleaseId = computeReleaseId(manifest)
      const matchesComputedId = manifest.releaseId === computedReleaseId
      const result = {
        ok: true,
        releaseId: manifest.releaseId,
        computedReleaseId,
        matchesComputedId,
        appVersion: manifest.appVersion,
        edition: manifest.edition ?? 'remote',
        immutableWithPrevious: null,
      }
      if (options['apk-version'] !== undefined && options['apk-version'] !== manifest.appVersion) {
        result.ok = false
        result.error = {
          code: 'apk-version-mismatch',
          expected: manifest.appVersion,
          actual: options['apk-version'],
        }
      } else if (options.previous !== undefined) {
        let previous
        try {
          previous = validateManifest(readJsonFile(options.previous, 'previous-manifest'))
        } catch (error) {
          writeJson(validationError('previous-manifest-invalid', error))
          process.exitCode = 1
          return
        }
        const immutability = checkReleaseImmutability(previous, manifest)
        result.immutableWithPrevious = immutability.ok
        if (!immutability.ok) {
          result.ok = false
          result.error = { code: 'immutable-field-changed', mismatches: immutability.mismatches }
        }
      }
      if (result.ok && requireComputed && !matchesComputedId) {
        result.ok = false
        result.error = { code: 'release-id-mismatch' }
      }
      writeJson(result)
      if (!result.ok) process.exitCode = 1
      return
    }

    if (command === 'verify-triple') {
      if (!onlyOptions(parsed, ['file', 'capabilities', 'engine']) || !options.file || !options.capabilities) {
        usage()
        return
      }
      const manifest = readJsonFile(options.file, 'manifest')
      const capabilities = readJsonFile(options.capabilities, 'capabilities')
      const engine = options.engine === undefined ? undefined : readJsonFile(options.engine, 'engine')
      const result = verifyTriple({
        manifest,
        capabilities,
        ...(engine === undefined ? {} : { engine }),
      })
      writeJson(result)
      if (!result.ok) process.exitCode = 1
      return
    }

    if (command === 'lifecycle') {
      if (!onlyOptions(parsed, ['release-ids', 'deprecated-in', 'removed-in']) ||
          !options['release-ids'] || !options['deprecated-in']) {
        usage()
        return
      }
      const releaseIds = options['release-ids'].split(',').map((item) => item.trim()).filter(Boolean)
      const result = checkDeprecatedFieldLifecycle({
        releaseIds,
        deprecatedIn: options['deprecated-in'],
        ...(options['removed-in'] === undefined ? {} : { removedIn: options['removed-in'] }),
      })
      writeJson(result)
      if (!result.ok) process.exitCode = 1
      return
    }

    if (command === 'rollback') {
      if (!onlyOptions(parsed, ['signals', 'baseline-unauthorized-rate']) || !options.signals) {
        usage()
        return
      }
      const signals = readJsonFile(options.signals, 'signals')
      if (signals === null || typeof signals !== 'object' || Array.isArray(signals)) {
        writeJson({ ok: false, error: { code: 'signals-invalid' } })
        process.exitCode = 1
        return
      }
      let baseline = 0
      if (options['baseline-unauthorized-rate'] !== undefined) {
        baseline = Number(options['baseline-unauthorized-rate'])
        if (!Number.isFinite(baseline) || baseline < 0) {
          writeJson({ ok: false, error: { code: 'baseline-invalid' } })
          process.exitCode = 1
          return
        }
      }
      const decision = createRollbackMonitor({ baselineUnauthorizedRate: baseline }).evaluate(signals)
      writeJson({ ok: true, ...decision })
      return
    }

    if (command === 'skew') {
      if (!onlyOptions(parsed, ['app-peer-version', 'host-peer-range', 'exact-peers']) ||
          !options['app-peer-version'] || options['host-peer-range'] === undefined) {
        usage()
        return
      }
      const exactPeers = options['exact-peers'] === undefined
        ? []
        : options['exact-peers'].split(',').map((item) => item.trim()).filter(Boolean)
      const decision = evaluatePeerSkew({
        appPeerVersion: options['app-peer-version'],
        hostPeerRange: options['host-peer-range'],
        exactPeers,
      })
      writeJson({ ok: true, ...decision })
      return
    }

    usage()
  } catch (error) {
    const code = error && typeof error === 'object' && typeof error.code === 'string'
      ? error.code
      : 'invalid-input'
    writeJson(validationError(code, error))
    process.exitCode = 1
  }
}

run()
