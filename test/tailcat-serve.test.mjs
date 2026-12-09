import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTailcatServe, resolveTailcatCli } from '../lib/tailcat-serve.js';

const FIXTURE = path.join(import.meta.dirname, 'fixtures', 'fake-tailcat-cli.mjs');
const ADDRESS = `tc${'Y'.repeat(60)}`;

/** 用 node 跑 fixture，替掉真二进制；地址通过环境变量塞进去。 */
const fakeSpawn = (bin, args, options) =>
  spawn(process.execPath, [bin, ...args], { ...options, env: { ...process.env, ...(options.env || {}) } });

function makeServe(extra = {}) {
  return createTailcatServe({
    port: 3082,
    spawnBinary: () => FIXTURE,
    spawnImpl: fakeSpawn,
    ...extra,
  });
}

const waitFor = async (fn, timeoutMs = 3000, stepMs = 20) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, stepMs));
  }
};

test('resolveTailcatCli：显式 / 环境变量 / 缓存目录 / 找不到', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-cli-'));

  // 显式优先
  const explicit = path.join(home, 'tc-explicit');
  fs.writeFileSync(explicit, '', { mode: 0o755 });
  assert.equal(resolveTailcatCli({ explicit, homeDir: home, env: {} }), explicit);

  // 环境变量
  const viaEnv = path.join(home, 'tc-env');
  fs.writeFileSync(viaEnv, '', { mode: 0o755 });
  assert.equal(
    resolveTailcatCli({ explicit: '/nope', homeDir: home, env: { DSH_FLAB_TAILCAT_CLI: viaEnv } }),
    viaEnv,
  );

  // 正式安装位置优先于缓存目录
  const optDir = path.join(home, '.local', 'opt', 'tailcat');
  fs.mkdirSync(optDir, { recursive: true });
  const installed = path.join(optDir, 'tailcat');
  fs.writeFileSync(installed, '', { mode: 0o755 });
  assert.equal(resolveTailcatCli({ homeDir: home, env: {} }), installed, '安装位置优先于缓存');

  // 缓存目录（我们自己下载的位置）
  const cacheDir = path.join(home, '.cache', 'dsh-flab', 'tailcat');
  fs.mkdirSync(cacheDir, { recursive: true });
  const cached = path.join(cacheDir, 'tailcat');
  fs.writeFileSync(cached, '', { mode: 0o755 });
  fs.rmSync(installed);
  assert.equal(resolveTailcatCli({ homeDir: home, env: {} }), cached);

  // 找不到就 null，不抛
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-cli2-'));
  assert.equal(resolveTailcatCli({ homeDir: empty, env: { PATH: '' } }), null);
});

test('serve：从 stderr 抓到地址即 ready，端口如实暴露', async () => {
  const got = [];
  const sv = makeServe({
    port: 3082,
    env: { FAKE_TC_ADDRESS: ADDRESS },
    onAddress: (a) => got.push(a),
  });

  assert.equal(sv.status().available, true);
  assert.equal(sv.status().ready, false);
  sv.start();

  const addr = await waitFor(() => sv.address());
  assert.equal(addr, ADDRESS);
  assert.deepEqual(got, [ADDRESS]);
  assert.deepEqual(sv.status(), {
    mode: 'serve',
    available: true,
    running: true,
    ready: true,
    address: ADDRESS,
    restarts: 0,
    port: 3082,
    key: null,
  });

  await sv.close();
});

test('serve：地址打在 stdout 也认（官方 CLI 两条流都可能）', async () => {
  const sv = makeServe({ env: { FAKE_TC_ADDRESS: ADDRESS, FAKE_TC_STDOUT: '1' } });
  sv.start();
  const addr = await waitFor(() => sv.address());
  assert.equal(addr, ADDRESS);
  await sv.close();
});

test('serve：噪声行不会被当成地址', async () => {
  const sv = makeServe({ env: { FAKE_TC_QUIET: '1' } });
  sv.start();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sv.address(), '', '只打了 bootstrap/proxying 噪声时不能给地址');
  assert.equal(sv.status().ready, false);
  await sv.close();
});

test('serve：进程退出会按退避重拉', async () => {
  const sv = makeServe({ env: { FAKE_TC_ADDRESS: ADDRESS, FAKE_TC_EXIT: '1' } });
  sv.start();
  const restarted = await waitFor(() => sv.status().restarts > 0, 5000);
  assert.ok(restarted, '应当重拉');
  await sv.close();
});

test('close 之后不再重拉', async () => {
  const sv = makeServe({ env: { FAKE_TC_ADDRESS: ADDRESS, FAKE_TC_EXIT: '1' } });
  sv.start();
  await sv.close();
  const before = sv.status().restarts;
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(sv.status().restarts, before, '关掉之后不能再拉起来');
  assert.equal(sv.address(), '');
});

test('没有二进制时不抛，只是不可用', () => {
  const sv = createTailcatServe({ port: 3082, spawnBinary: () => null });
  assert.equal(sv.status().available, false);
  sv.start(); // 不该抛
  assert.equal(sv.status().running, false);
});

test('固定身份：key 存在时把 --key 传给 tailcat serve', async () => {
  const seen = [];
  const spawnSpy = (bin, args, options) => {
    seen.push(args.slice());
    return fakeSpawn(bin, args, options);
  };
  const sv = createTailcatServe({
    port: 3082,
    spawnBinary: () => FIXTURE,
    spawnImpl: spawnSpy,
    key: 'unit-test',
    keyExists: () => true,
    env: { FAKE_TC_ADDRESS: ADDRESS },
  });
  sv.start();
  await waitFor(() => sv.address());

  assert.deepEqual(seen[0], ['serve', '--key=unit-test', '3082'], '参数顺序与 key 都要对');
  assert.equal(sv.status().key, 'unit-test');
  await sv.close();
});

test('固定身份：key 缺失时先 genkey 一次，之后不再重复', async () => {
  let genCalls = 0;
  const sv = createTailcatServe({
    port: 3082,
    spawnBinary: () => FIXTURE,
    spawnImpl: fakeSpawn,
    key: 'unit-test',
    keyExists: () => false,
    runGenkey: () => {
      genCalls += 1;
      return true;
    },
    env: { FAKE_TC_ADDRESS: ADDRESS },
  });
  sv.start();
  await waitFor(() => sv.address());
  assert.equal(genCalls, 1, '第一次拉起才生成身份');

  // 模拟崩溃重拉：不该再 genkey
  await sv.close();
  const sv2 = createTailcatServe({
    port: 3082,
    spawnBinary: () => FIXTURE,
    spawnImpl: fakeSpawn,
    key: 'unit-test',
    keyExists: () => true,
    runGenkey: () => {
      genCalls += 1;
      return true;
    },
    env: { FAKE_TC_ADDRESS: ADDRESS },
  });
  sv2.start();
  await waitFor(() => sv2.address());
  assert.equal(genCalls, 1, '已存在的身份不该被重新生成（会换地址）');
  await sv2.close();
});

test('生成身份失败也不拦着起服（地址会变，但 P2P 能用）', async () => {
  const seen = [];
  const spawnSpy = (bin, args, options) => {
    seen.push(args.slice());
    return fakeSpawn(bin, args, options);
  };
  const sv = createTailcatServe({
    port: 3082,
    spawnBinary: () => FIXTURE,
    spawnImpl: spawnSpy,
    key: 'unit-test',
    keyExists: () => false,
    runGenkey: () => false,
    env: { FAKE_TC_ADDRESS: ADDRESS },
  });
  sv.start();
  await waitFor(() => sv.address());
  assert.deepEqual(seen[0], ['serve', '3082'], 'genkey 失败就不带 --key，但照样起');
  await sv.close();
});
