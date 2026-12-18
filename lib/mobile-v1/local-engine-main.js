/**
 * CLI entry for the embedded local Host engine (M4-02).
 *
 * Only explicit `DSH_HOME` / `DSH_CORDIS_CONFIG` / `DSH_SESSION_ROOT`,
 * `DSH_RUNTIME_CLOSURE_HASH`, `DSH_INSTANCE_ID` and `DSH_ENGINE_PORT` are
 * accepted. Failures print a code-only line on stderr and never emit a token.
 */
import { writeSync } from 'node:fs'

import { formatEngineError, startLocalEngine } from './local-engine.js'

function fail(code) {
  writeSync(2, formatEngineError(code))
  process.exitCode = 1
}

const started = await startLocalEngine({ env: process.env }).catch(() => ({ ok: false, code: 'local-engine-invalid' }))
if (!started.ok) {
  fail(started.code)
} else {
  const { engine } = started
  engine.announce()
  const shutdown = async () => {
    try {
      await engine.close()
    } catch {
      // shutdown failures do not expose secrets
    }
    process.exit(0)
  }
  process.on('SIGTERM', () => { void shutdown() })
  process.on('SIGINT', () => { void shutdown() })
}
