import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { resolveStateDir } from '../lib/state.js';

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-outer-link-state-'));
}

test('DSH_HOME 优先于 ~/.dsh', () => {
  const root = tmpdir();
  const home = path.join(root, 'desktop-home');
  const got = resolveStateDir({ homeDir: root, env: { DSH_HOME: home } });
  assert.equal(got, path.join(home, 'dsh-outer-link'));
});

test('未设 DSH_HOME 时落在 ~/.dsh', () => {
  const root = tmpdir();
  const got = resolveStateDir({ homeDir: root, env: {} });
  assert.equal(got, path.join(root, '.dsh', 'dsh-outer-link'));
});

test('老目录自动迁移且不删除原目录', () => {
  const root = tmpdir();
  const legacy = path.join(root, '.dsh', 'dsh-outer-link');
  fs.mkdirSync(legacy, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(legacy, 'tokens.json'), '{"v":2,"tokens":[]}');

  const home = path.join(root, 'desktop-home');
  const got = resolveStateDir({ homeDir: root, env: { DSH_HOME: home } });

  assert.equal(got, path.join(home, 'dsh-outer-link'));
  assert.equal(fs.readFileSync(path.join(got, 'tokens.json'), 'utf8'), '{"v":2,"tokens":[]}');
  assert.ok(fs.existsSync(legacy), '旧目录必须保留，便于回滚');
});

test('CLI 无 DSH_HOME 时自动认桌面端 home', () => {
  const root = tmpdir();
  const desktop = path.join(root, '.dsh-desktop', 'home');
  fs.mkdirSync(path.join(desktop, 'profiles'), { recursive: true });

  const got = resolveStateDir({ homeDir: root, env: {} });
  assert.equal(got, path.join(desktop, 'dsh-outer-link'));
});

test('两边都装时 --state-dir 语义由调用方覆盖', () => {
  const root = tmpdir();
  const explicit = path.join(root, 'custom', 'state');
  assert.equal(resolveStateDir({ homeDir: root, env: { DSH_HOME: explicit } }), path.join(explicit, 'dsh-outer-link'));
});
