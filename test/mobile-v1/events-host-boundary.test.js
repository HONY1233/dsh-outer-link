import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'
import test from 'node:test'

const ROOTS = ['android/app/src/main', 'flutter_ui/lib']
const EXTS = new Set(['.kt', '.java', '.dart', '.xml', '.gradle', '.kts'])

function collect(dir) {
  const files = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stats = statSync(full)
    if (stats.isDirectory()) files.push(...collect(full))
    else if (EXTS.has(extname(entry))) files.push(full)
  }
  return files
}

test('APK and Flutter client sources never consume host-only official downlinks', () => {
  const offenders = []
  for (const root of ROOTS) {
    for (const file of collect(root)) {
      const text = readFileSync(file, 'utf8')
      if (/events\.host|\/api\/events\.mux|\/api\/events\.host/.test(text)) offenders.push(file)
    }
  }
  assert.deepEqual(offenders, [])
})
