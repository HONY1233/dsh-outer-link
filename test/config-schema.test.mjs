/**
 * Config schema 与 DEFAULTS 的一致性回归。
 *
 * defaults.js 里默认值存在两处（schema default + DEFAULTS），必须逐字段相等——
 * 否则「加载期填充的默认值」和「apply 内兜底的默认值」会分叉，
 * 表现为改了一处忘了另一处。这条测试让漂移在 CI 阶段就爆出来。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { Config, DEFAULTS } from '../lib/defaults.js';

test('Config schema 填充的默认值与 DEFAULTS 逐字段一致', () => {
  const resolved = Config({});
  for (const [key, expected] of Object.entries(DEFAULTS)) {
    assert.ok(key in resolved, `schema 缺字段：${key}`);
    assert.deepEqual(resolved[key], expected, `字段 ${key} 的 schema default 与 DEFAULTS 不一致`);
  }
});

test('Config schema 拒绝 union 之外的值（挂载期响亮失败的数据源）', () => {
  assert.throws(
    () => Config({ tailcatMode: 'bogus' }),
    /tailcatMode/,
    'tailcatMode 传非法值必须抛 ValidationError（真实宿主里表现为插件加载失败并指明字段）',
  );
});
