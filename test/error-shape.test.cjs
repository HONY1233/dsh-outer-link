// 2026-12-10：新增。错误形状统一：老字段不动，另补 {code,message,retryable}。
'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { errorInfoOf, withErrorInfo } = require('../lib/relay/error-shape.cjs');

test('没有错误时给 null，不造一个空壳', () => {
  assert.equal(errorInfoOf(null), null);
  assert.equal(errorInfoOf(''), null);
  assert.equal(errorInfoOf('   '), null);
  assert.equal(errorInfoOf({}), null);
});

test('只有一句中文时：码是 unknown，确定性措辞判不可重试', () => {
  const missing = errorInfoOf('缺少 Cloudflare 隧道 token，请在面板重新连接一次');
  assert.equal(missing.code, 'unknown');
  assert.equal(missing.retryable, false, '「缺少 token」重试一百次也没用');

  const flaky = errorInfoOf('连接超时');
  assert.equal(flaky.retryable, true, '超时值得再试');
});

test('带码的对象按码判可重试性，显式 retryable 优先', () => {
  assert.deepEqual(errorInfoOf({ code: 'cf_timeout', message: '请求 Cloudflare 超时' }), {
    code: 'cf_timeout',
    message: '请求 Cloudflare 超时',
    retryable: true,
  });
  assert.equal(errorInfoOf({ code: 'cf_dns_conflict', message: '域名已有同名 CNAME' }).retryable, false);
  assert.equal(errorInfoOf({ code: 'whatever', message: 'x', retryable: false }).retryable, false);
  assert.equal(errorInfoOf({ code: 'whatever', message: 'x' }).retryable, true, '认不出的码按可重试处理');
});

test('Error 实例与对象两种形状都能收', () => {
  const error = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
  const info = errorInfoOf(error);
  assert.equal(info.code, 'ECONNREFUSED');
  assert.equal(info.message, 'connect ECONNREFUSED');
  assert.equal(info.retryable, true);
});

test('withErrorInfo 只加一格，老字段一个字不动', () => {
  const status = { available: true, running: false, error: '启动失败' };
  const merged = withErrorInfo(status);
  assert.equal(merged.error, '启动失败');
  assert.equal(merged.available, true);
  assert.equal(merged.errorInfo.message, '启动失败');
  assert.equal(status.errorInfo, undefined, '不许改动入参');
});

test('withErrorInfo 对 null / 非对象原样返回', () => {
  assert.equal(withErrorInfo(null), null);
  assert.equal(withErrorInfo(undefined), undefined);
  assert.deepEqual(withErrorInfo([1, 2]), [1, 2]);
});
