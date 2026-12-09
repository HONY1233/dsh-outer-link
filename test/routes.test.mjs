import test from 'node:test';
import assert from 'node:assert/strict';

import {
  pathnameForRouting,
  stripTrailingSlashesLinear,
  normalizeRoute,
  unsafeRequestTarget,
} from '../lib/routes.js';

test('pathnameForRouting：同时剥 ? 和 #', () => {
  assert.equal(pathnameForRouting('/x?y#/authAdminUnlock'), '/x');
  assert.equal(pathnameForRouting('/x#y?z'), '/x');
  assert.equal(pathnameForRouting('/plain'), '/plain');
  assert.equal(pathnameForRouting('/a/b/'), '/a/b/');
});

test('pathnameForRouting：边界输入', () => {
  assert.equal(pathnameForRouting('?a=1'), '/');
  assert.equal(pathnameForRouting('#frag'), '/');
  assert.equal(pathnameForRouting(''), '/');
  assert.equal(pathnameForRouting(null), '/');
  assert.equal(pathnameForRouting(undefined), '/');
});

test('stripTrailingSlashesLinear：线性去尾斜杠', () => {
  assert.equal(stripTrailingSlashesLinear('/a///'), '/a');
  assert.equal(stripTrailingSlashesLinear('/a'), '/a');
  assert.equal(stripTrailingSlashesLinear('/'), '/');
  assert.equal(stripTrailingSlashesLinear(''), '');
  assert.equal(stripTrailingSlashesLinear('/a/b//'), '/a/b');
});

test('normalizeRoute：组合行为', () => {
  assert.equal(normalizeRoute('/a/b///?q=1#f'), '/a/b');
  assert.equal(normalizeRoute('#/authAdminUnlock'), '/');
});

test('去尾斜杠：10 万斜杠不退化（防 ReDoS）', () => {
  const input = '/a' + '/'.repeat(100000);
  const t0 = Date.now();
  const out = stripTrailingSlashesLinear(input);
  const ms = Date.now() - t0;
  assert.equal(out, '/a');
  assert.ok(ms < 500, `耗时 ${ms}ms，疑似非线性实现`);
});

test('★ unsafeRequestTarget：absolute-form / 网络路径 / .. 段', () => {
  assert.equal(unsafeRequestTarget('http://evil/dsh-outer-link/v1/pair'), 'absolute-form');
  assert.equal(unsafeRequestTarget('//evil/x'), 'network-path');
  assert.equal(unsafeRequestTarget('/a/../dsh-outer-link/v1/pair'), 'dot-dot-segment');
  assert.equal(unsafeRequestTarget('/a/b'), null);
  assert.equal(unsafeRequestTarget('/'), null);
  assert.equal(unsafeRequestTarget('/a/..b'), null, '仅 .. 段才拦');
});
