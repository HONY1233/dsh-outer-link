/**
 * Canonical rootfs closure hash shared by the local engine build pipeline and
 * Android Verification (M4-01/M4-05).
 *
 * Algorithm `sha256-path-nul-sha256-hex-lf-v1`: walk regular files in POSIX
 * relative-path sort order; for each file update the SHA-256 with the UTF-8
 * relative path, a NUL byte, the lowercase hex SHA-256 of its bytes, and LF.
 * The Android extractor implements the same framing so a modified or partial
 * rootfs is rejected before Node starts.
 * @module dsh-mobile-v1/local-engine-rootfs
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Identifier of the tree-hash framing. */
export const ROOTFS_HASH_ALGORITHM = 'sha256-path-nul-sha256-hex-lf-v1'

function walk(root, prefix, out) {
  const entries = readdirSync(join(root, prefix), { withFileTypes: true })
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const entry of entries) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    const full = join(root, rel)
    if (entry.isDirectory()) walk(root, rel, out)
    else if (entry.isFile()) out.push(rel)
  }
}

/**
 * Compute the canonical hash of a rootfs directory.
 * @param {string} root - rootfs directory.
 * @returns {{ hash: string, files: string[] }} lowercase hex digest and sorted paths.
 */
export function hashRootfsTree(root) {
  const files = []
  walk(root, '', files)
  const hash = createHash('sha256')
  for (const rel of files) {
    const data = readFileSync(join(root, rel))
    const digest = createHash('sha256').update(data).digest('hex')
    hash.update(rel, 'utf8')
    hash.update(Buffer.from([0]))
    hash.update(digest, 'utf8')
    hash.update(Buffer.from([10]))
  }
  return { hash: hash.digest('hex'), files }
}

/** True when `candidate` is a regular file. */
export function isRegularFile(path) {
  try { return statSync(path).isFile() } catch { return false }
}
