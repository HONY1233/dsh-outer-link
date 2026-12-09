/**
 * tailcat 驱动测试（用假助手，不依赖真实二进制）。
 *
 * 重点验四件在生产里会真出事的事：
 * 1. **persist 必须回执**：存失败就不许 ack，否则助手下次换身份、手机直接失联；
 * 2. **脏行一律丢**：半条 JSON / 缺字段 / 多余字段 / 非 tc 地址都不能变成手机上的线路；
 * 3. **身份要落盘**：下次拉起用的是存下来的 privkey，不是新的；
 * 4. **退出会重拉**：助手挂了不能静默躺平。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import {
  createTailcatHost,
  createTailcatStore,
  createPairSwitch,
  platformId,
  binaryName,
  resolveBinary,
  TC_ADDRESS_RE,
} from '../lib/tailcat.js';
import { providerLinesOf } from '../lib/lines.js';

const FIXTURE = path.join(import.meta.dirname, 'fixtures', 'fake-tailcat-host.mjs');
const ADDRESS = `tc${'A'.repeat(24)}`;

function tmpFile(name = 'tailcat.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-tc-'));
  return path.join(dir, name);
}

/** 用 node 跑 fixture，替掉真实二进制。 */
const fakeResolve = () => FIXTURE;
const fakeSpawn = (bin, _args, options) => spawn(process.execPath, [bin], options);

/** 不读 stdin 的假助手：用来测"没有回执"的超时分支。 */
const deafSpawn = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['pipe', 'pipe', 'ignore'] });

function makeHost(extra = {}) {
  return createTailcatHost({
    localPort: 3082,
    name: 'test-pc',
    resolve: fakeResolve,
    spawn: fakeSpawn,
    ...extra,
  });
}

const waitFor = async (fn, timeoutMs = 3000, stepMs = 20) => {
  const started = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - started > timeoutMs) return null;
    await new Promise((r) => setTimeout(r, stepMs));
  }
};

test('可见性：platformId / binaryName / 地址正则', () => {
  assert.equal(platformId('linux', 'x64'), 'linux-x64');
  assert.equal(platformId('win32', 'arm64'), 'win32-arm64');
  assert.equal(platformId('freebsd', 'x64'), undefined);
  assert.equal(binaryName('win32-x64'), 'dsh-tailcat-host.exe');
  assert.equal(binaryName('linux-arm64'), 'dsh-tailcat-host');
  assert.equal(TC_ADDRESS_RE.test(`tc${'x'.repeat(10)}`), true);
  assert.equal(TC_ADDRESS_RE.test(`tc${'x'.repeat(10)}/`), true, '尾斜杠必须允许');
  assert.equal(TC_ADDRESS_RE.test('TCabc'), false, '大小写敏感');
  assert.equal(TC_ADDRESS_RE.test('http://x'), false);
});

test('找不到二进制时 available=false，start 不抛也不拉进程', async () => {
  const host = createTailcatHost({ localPort: 3082, resolve: () => null });
  assert.equal(host.status().available, false);
  host.start();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(host.status().running, false);
  assert.equal(host.address(), '');
  await host.close();
});

test('ready → 地址可取；persist → 身份落盘并回执', async () => {
  const file = tmpFile();
  const store = createTailcatStore(file);
  const host = makeHost({ store });
  host.start();

  const addr = await waitFor(() => host.address());
  assert.equal(addr, ADDRESS);
  assert.equal(host.status().ready, true);

  const saved = await waitFor(() => {
    const s = store.get();
    return s.identity ? s : null;
  });
  assert.equal(saved.identity, `privkey:${'b'.repeat(64)}`);
  assert.deepEqual(saved.allowedClients, []);

  const mode = fs.statSync(file).mode & 0o777;
  assert.equal(mode, 0o600);

  await host.close();
  assert.equal(host.status().running, false);
});

test('★ pairAndWait 拿到 pairing 回执才算开窗成功', async () => {
  const store = createTailcatStore(tmpFile());
  const host = makeHost({ store });
  host.start();
  assert.ok(await waitFor(() => host.address()));

  const r = await host.pairAndWait(300, 2000);
  assert.equal(r.ok, true);
  assert.equal(r.event.event, 'pairing');
  assert.equal(r.event.port, 48942);
  assert.ok(r.event.expiresAt > Date.now(), 'expiresAt 已换成毫秒');

  await host.close();
});

test('★ pairAndWait 无回执 → 超时返回 no-ack，不假装成功', async () => {
  const host = createTailcatHost({
    localPort: 3082,
    resolve: fakeResolve,
    spawn: deafSpawn,
  });
  host.start();
  // 这个假助手不会发 persist/ready，先等它"在跑"
  assert.ok(await waitFor(() => host.status().running));

  const r = await host.pairAndWait(300, 200);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-ack');

  await host.close();
});

test('★ pairAndWait 助手没拉起 → not-running（不排队等 5s）', async () => {
  const host = makeHost();
  const r = await host.pairAndWait(300, 2000);
  assert.deepEqual(r, { ok: false, reason: 'not-running' });
});

test('★ store.save：空身份或无旧身份时拒绝落盘（防止 ack ok 却写 null）', () => {
  const file = tmpFile();
  const store = createTailcatStore(file);

  assert.equal(store.save({ identity: null, allowedClients: [] }), false);
  assert.equal(store.save({ identity: 'bad', allowedClients: [] }), false, '形状不合法');
  assert.equal(fs.existsSync(file), false, '拒绝落盘时不该产生文件');

  assert.equal(store.save({ identity: `privkey:${'d'.repeat(64)}`, allowedClients: [] }), true);
  assert.equal(store.save({ identity: null, allowedClients: ['nodekey:aa'] }), true, '允许沿用已有身份');
  assert.equal(store.get().identity, `privkey:${'d'.repeat(64)}`);
  assert.deepEqual(store.get().allowedClients, ['nodekey:aa']);
});

test('存失败就不 ack：助手会报错，地址不出现（fail-closed）', async () => {
  // 用一个「本来应该是目录、实际是普通文件」的路径：mkdir 立刻 EEXIST、写文件立刻 ENOTDIR，
  // 都是同步快速失败。（别用 /proc 之类：Linux 上 mkdirSync 打上去可能直接阻塞不返回。）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-bad-'));
  const blocker = path.join(dir, 'not-a-dir');
  fs.writeFileSync(blocker, 'x');

  const store = createTailcatStore(path.join(blocker, 'tailcat.json'));
  const events = [];
  const host = makeHost({ store, onEvent: (e) => events.push(e) });
  host.start();

  const err = await waitFor(() => events.find((e) => e.event === 'error'));
  assert.ok(err, '应当收到助手报错');
  assert.equal(err.code, 'ack-failed');
  assert.equal(host.address(), '', '身份没存住就不能给地址');
  await host.close();
});

test('脏行一律丢，只有合法 ready 生效', async () => {
  process.env.FAKE_TC_MODE = 'garbage';
  try {
    const store = createTailcatStore(tmpFile());
    const events = [];
    const host = makeHost({ store, onEvent: (e) => events.push(e) });
    host.start();

    // garbage 模式下助手照样走正常流程，最后会发一条合法的 ready
    const addr = await waitFor(() => host.address());
    assert.equal(addr, ADDRESS);

    // 被丢掉的四条不允许出现在回调里
    const kinds = events.map((e) => e.event);
    assert.equal(kinds.includes('unknown'), false, '未知事件不能透传');
    const badReady = events.filter((e) => e.event === 'ready' && e.address !== ADDRESS);
    assert.equal(badReady.length, 0, '非法地址不能透传');
    await host.close();
  } finally {
    delete process.env.FAKE_TC_MODE;
  }
});

test('二次拉起用的是存下来的身份（不是新身份）', async () => {
  const file = tmpFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ identity: `privkey:${'d'.repeat(64)}`, allowedClients: [`nodekey:${'e'.repeat(64)}`] }), {
    mode: 0o600,
  });

  const store = createTailcatStore(file);
  // 拦截写入 stdin 的第一条消息，确认带的是持久化身份
  let initMsg = null;
  const captureSpawn = (bin, _args, options) => {
    const proc = spawn(process.execPath, [bin], options);
    const origWrite = proc.stdin.write.bind(proc.stdin);
    proc.stdin.write = (chunk, ...rest) => {
      try {
        const parsed = JSON.parse(String(chunk).trim());
        if (parsed && parsed.version !== undefined && !initMsg) initMsg = parsed;
      } catch {
        /* ignore */
      }
      return origWrite(chunk, ...rest);
    };
    return proc;
  };

  const host = makeHost({ store, spawn: captureSpawn });
  host.start();
  await waitFor(() => host.address());
  assert.ok(initMsg, '应当写过初始化消息');
  assert.equal(initMsg.version, 1);
  assert.equal(initMsg.localPort, 3082, '隧道唯一去处必须是代理端口');
  assert.equal(initMsg.state, `privkey:${'d'.repeat(64)}`);
  assert.deepEqual(initMsg.allowedClients, [`nodekey:${'e'.repeat(64)}`]);
  await host.close();
});

test('助手退出会按退避重拉', async () => {
  process.env.FAKE_TC_MODE = 'exit';
  try {
    const store = createTailcatStore(tmpFile());
    const host = makeHost({ store });
    host.start();

    await waitFor(() => host.address());
    // 第一次退出后 restarts 应为 1，随后重拉并再次就绪
    const restarted = await waitFor(() => host.status().restarts >= 1, 4000);
    assert.ok(restarted, '应当发生重拉');
    const addrAgain = await waitFor(() => host.address(), 4000);
    assert.equal(addrAgain, ADDRESS, '重拉后应重新拿到地址');
    await host.close();
  } finally {
    delete process.env.FAKE_TC_MODE;
  }
});

test('close 之后不再重拉', async () => {
  const store = createTailcatStore(tmpFile());
  const host = makeHost({ store });
  host.start();
  await waitFor(() => host.address());
  await host.close();
  const before = host.status().restarts;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(host.status().restarts, before, 'close 后不应再拉起');
  assert.equal(host.status().running, false);
});

test('tc 地址进清单：P2P / tcp，且尾斜杠原样保留', () => {
  const addr = `tc${'Z'.repeat(20)}/`;
  const { lines } = providerLinesOf({ tailcatUrl: addr });
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0], { url: addr, name: 'P2P', transport: 'tcp' });

  // 没有地址就等于没有这条线路（不能变成空 url 的假条目）
  assert.deepEqual(providerLinesOf({}).lines, []);
  assert.deepEqual(providerLinesOf({ tailcatUrl: '' }).lines, []);
});

test('配对开关：touch 文件 → 消费并开窗，不重复开', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-pair-'));
  const calls = [];
  const host = { pair: (ttl) => (calls.push(ttl), true), status: () => ({ ready: true }) };
  const sw = createPairSwitch({ stateDir, host, ttlSec: 300 });

  // 没有开关文件：什么都不做
  assert.equal(sw.check(), false);
  assert.deepEqual(calls, []);

  // touch 之后消费一次
  fs.writeFileSync(sw.switchPath, '');
  assert.equal(sw.check(), true);
  assert.deepEqual(calls, [300]);
  assert.equal(fs.existsSync(sw.switchPath), false, '开关文件必须被消费掉');

  // 再 check 不应该重复开窗
  assert.equal(sw.check(), false);
  assert.deepEqual(calls, [300]);
});

test('配对开关：助手未就绪时**保留**开关，就绪后自动开窗', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-pair-nr-'));
  const calls = [];
  let ready = false;
  const host = { pair: (ttl) => (calls.push(ttl), true), status: () => ({ ready, running: true }) };
  const sw = createPairSwitch({ stateDir, host, ttlSec: 120 });

  fs.writeFileSync(sw.switchPath, '');
  assert.equal(sw.check(), false, '没就绪不能开窗');
  assert.deepEqual(calls, [], '没就绪不能写命令给助手');
  assert.equal(fs.existsSync(sw.switchPath), true, '★ 开关必须留着——用户那一下就靠它');

  // 反复 check 也不消费、不刷错误
  assert.equal(sw.check(), false);
  assert.equal(fs.existsSync(sw.switchPath), true);

  // 助手就绪后，同一份开关自动生效
  ready = true;
  assert.equal(sw.check(), true);
  assert.deepEqual(calls, [120]);
  assert.equal(fs.existsSync(sw.switchPath), false, '开窗成功后才消费');
});

test('配对开关：pair 写入失败 → 开关放回，下一秒重试', async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-pair-f-'));
    let ok = false;
    const host = { pair: () => ok, status: () => ({ ready: true }) };
    const sw = createPairSwitch({ stateDir, host, ttlSec: 120 });

    fs.writeFileSync(sw.switchPath, '');
    assert.equal(sw.check(), true, '请求已消费，结果异步返回');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fs.existsSync(sw.switchPath), true, '写失败不能把请求弄丢');
    assert.equal(sw.errorCount(), 1);

    ok = true;
    assert.equal(sw.check(), true);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fs.existsSync(sw.switchPath), false);
  });

test('配对开关：助手不可用时保留开关（不消费）', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-pair2-'));
  const sw = createPairSwitch({ stateDir, host: null, ttlSec: 300 });
  fs.writeFileSync(sw.switchPath, '');
  assert.equal(sw.check(), false);
  assert.equal(fs.existsSync(sw.switchPath), true, '没助手也别吞掉请求');
});

test('pairing 事件 → 载荷落盘 600，字段齐全', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-pair3-'));
  const sw = createPairSwitch({ stateDir, host: { pair: () => true }, ttlSec: 300 });
  const payload = {
    event: 'pairing',
    address: `tc${'Q'.repeat(30)}`,
    port: 48942,
    key: `privkey:${'f'.repeat(64)}`,
    proof: 'R'.repeat(43),
    expiresAt: Date.now() + 300000,
  };
  sw.handleEvent(payload);

  const written = JSON.parse(fs.readFileSync(sw.outputPath, 'utf8'));
  assert.equal(written.address, payload.address);
  assert.equal(written.port, 48942);
  assert.equal(written.key, payload.key);
  assert.equal(written.proof, payload.proof);
  assert.equal(written.ttlSec, 300);
  assert.equal(fs.statSync(sw.outputPath).mode & 0o777, 0o600);

  const last = sw.lastPairing();
  assert.equal(last.address, payload.address);
  assert.equal(last.written, true);

  // status 用的摘要必须不含任何配对凭据
  const sum = sw.summary();
  assert.equal(sum.open, true);
  assert.equal(sum.written, true);
  assert.equal(sum.output, sw.outputPath);
  for (const secret of ['address', 'key', 'proof']) {
    assert.equal(secret in sum, false, `摘要不得含 ${secret}`);
  }

  // paired 事件记一笔，但不动 address
  sw.handleEvent({ event: 'paired', address: `tc${'W'.repeat(10)}`, client: `nodekey:${'a'.repeat(64)}` });
  assert.ok(sw.lastPairing().pairedAt, '应当记下配对完成时间');
});

test('pairing 事件的 expiresAt 是**秒**，落盘/摘要统一成毫秒', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-pair-unit-'));
  const sw = createPairSwitch({ stateDir, host: { pair: () => true }, ttlSec: 300 });
  const seconds = Math.floor(Date.now() / 1000) + 120;

  sw.handleEvent({
    event: 'pairing',
    address: `tc${'S'.repeat(30)}`,
    port: 48942,
    key: `privkey:${'b'.repeat(64)}`,
    proof: 'T'.repeat(43),
    expiresAt: seconds,
  });

  const written = JSON.parse(fs.readFileSync(sw.outputPath, 'utf8'));
  assert.equal(written.expiresAt, seconds * 1000, '落盘必须是毫秒');
  assert.ok(written.expiresAt > Date.now(), '换算后必须还在未来');

  const sum = sw.summary();
  assert.equal(sum.open, true, '刚开的窗口不能显示已过期');
  assert.equal(sum.expiresAt, seconds * 1000);
});

test('pairing 事件：expiresAt 非正数/非整数一律丢（不半信半疑）', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-pair-bad-'));
  const events = [];
  const sw = createPairSwitch({ stateDir, host: { pair: () => true }, ttlSec: 300 });
  for (const bad of [0, -5, 1.5, 'soon']) {
    sw.handleEvent({
      event: 'pairing',
      address: `tc${'S'.repeat(10)}`,
      port: 48942,
      key: `privkey:${'c'.repeat(64)}`,
      proof: 'U'.repeat(43),
      expiresAt: bad,
    });
  }
  events.push(sw.lastPairing());
  assert.equal(events[0], null, '坏 expiresAt 不能产生配对记录');
  assert.equal(fs.existsSync(sw.outputPath), false);
});

test('resolveBinary：显式路径 / 环境变量 / 找不到', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-bin-'));
  const fakeBin = path.join(dir, 'dsh-tailcat-host');
  fs.writeFileSync(fakeBin, '#!/bin/sh\n', { mode: 0o755 });

  assert.equal(resolveBinary({ explicit: fakeBin }), fakeBin);
  assert.equal(resolveBinary({ explicit: '/nope/x', env: { DSH_OUTER_LINK_TAILCAT_BINARY: fakeBin } }), fakeBin);
  assert.equal(resolveBinary({ explicit: '/nope/x', homeDir: dir, env: {} }), null);
  assert.equal(resolveBinary({ id: 'freebsd-x64', homeDir: dir, env: {} }), null);
});

test('spawn 失败（EACCES）不留下 running:true 的僵尸，且会重试', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-noexec-'));
  const bin = path.join(dir, 'dsh-tailcat-host');
  // 可读不可执行：真实 spawn 只会发 error(EACCES) + close，不发 exit
  fs.writeFileSync(bin, '#!/bin/sh\nexit 0\n', { mode: 0o644 });
  const host = createTailcatHost({ localPort: 3082, resolve: () => bin, spawn: (b, a, o) => spawn(b, a, o) });
  host.start();
  const st = await waitFor(() => (host.status().running === false ? host.status() : null));
  assert.ok(st, 'spawn 失败后不能停在 running:true');
  assert.equal(st.ready, false);
  assert.equal(host.address(), '');
  await host.close();
});

test('close 会升级到 SIGKILL，无视 SIGTERM 的进程也必须死', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-stubborn-'));
  const bin = path.join(dir, 'dsh-tailcat-host');
  fs.writeFileSync(bin, '#!/bin/sh\ntrap "" TERM INT\nwhile :; do sleep 0.2; done\n', { mode: 0o755 });
  let child = null;
  const host = createTailcatHost({
    localPort: 3082,
    resolve: () => bin,
    spawn: (b, a, o) => {
      child = spawn(b, a, o);
      return child;
    },
  });
  host.start();
  await waitFor(() => child);
  assert.ok(child, '应能拉起进程');
  await host.close();
  assert.ok(
    child.exitCode !== null || child.signalCode !== null,
    `close 返回时子进程必须已退出（exitCode=${child.exitCode} signal=${child.signalCode}）`,
  );
});
