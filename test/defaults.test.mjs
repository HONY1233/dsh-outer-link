/**
 * 默认值一致性：`DEFAULTS` ↔ `Config` schema ↔ `config/defaults.yml`。
 *
 * 为什么值得一条测试：这三份东西必须同值，否则用户看到的默认值（yml）
 * 和实际生效的（schema）会不一样，而症状往往只是"某个开关怎么改都没反应"。
 * 之前 lineSources 少六个键就是这么丢的——配置写对了也被 schema 剥掉。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { Config, DEFAULTS } from '../lib/defaults.js';

const YML = path.join(import.meta.dirname, '..', 'config', 'defaults.yml');

/** 极简 YAML 读取：本文件只有一层 `key: value`，不需要完整解析器。 */
function readYml(file) {
  const rows = new Map();
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) continue;
    const m = /^([A-Za-z][A-Za-z0-9]*):\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    const hash = value.indexOf(' #');
    if (hash !== -1) value = value.slice(0, hash).trim();
    if (/^'.*'$/.test(value) || /^".*"$/.test(value)) value = value.slice(1, -1);
    rows.set(m[1], value);
  }
  return rows;
}

test('Config 能解析出 DEFAULTS 的每一个键，且默认值相同', () => {
  const resolved = Config({});
  for (const key of Object.keys(DEFAULTS)) {
    assert.ok(key in resolved, `schema 缺字段 ${key}`);
    assert.deepEqual(resolved[key], DEFAULTS[key], `${key} 的 schema 默认值与 DEFAULTS 不一致`);
  }
});

test('config/defaults.yml 与 DEFAULTS 键集合完全一致（多一个少一个都算漂移）', () => {
  const yml = readYml(YML);
  const ymlKeys = [...yml.keys()].sort();
  const defKeys = Object.keys(DEFAULTS).sort();
  assert.deepEqual(ymlKeys, defKeys);
});

test('config/defaults.yml 的标量值与 DEFAULTS 一致', () => {
  const yml = readYml(YML);
  for (const [key, raw] of yml) {
    const value = DEFAULTS[key];
    if (value && typeof value === 'object') continue; // lineSources: {}
    assert.equal(raw, String(value), `${key} 在 yml 里是 ${raw}，DEFAULTS 是 ${String(value)}`);
  }
});

test('lineSources 的 schema 覆盖 providerLinesOf 读到的全部键', () => {
  // 与 lib/lines.js 的 add(...) 调用保持同步：少一个键 = 用户配了也不生效
  const expected = [
    'manualLanUrl',
    'manualLanUrlName',
    'manualTcpUrl',
    'zeroNewsUrl',
    'frpUrl',
    'jdxbUrl',
    'jdxbTcpUrl',
    'tailcatUrl',
  ];
  const resolved = Config({ lineSources: Object.fromEntries(expected.map((k) => [k, 'x'])) });
  assert.deepEqual(Object.keys(resolved.lineSources).sort(), [...expected].sort());
  assert.equal('cfDomain' in resolved.lineSources, false, 'cfDomain 是死字段，不该再出现在 schema');
});
