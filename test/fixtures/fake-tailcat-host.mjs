#!/usr/bin/env node
/**
 * 假 tailcat 助手：只为测试驱动逻辑，不实现任何隧道。
 *
 * 行为：
 * 1. 收到第 0 条初始化消息 → 发一条 `persist` 要回执；
 * 2. 收到 `ack{ok:true}` → 发 `ready` 带地址；
 * 3. `FAKE_TC_MODE=garbage` 时先喷一堆脏行（非 JSON / 缺字段 / 多余字段 / 非 tc 地址）；
 * 4. `FAKE_TC_MODE=exit` 时发完 ready 就退，用来测重拉；
 * 5. 其它命令原样回显成 `error` 事件，便于断言 write 通路。
 */

import readline from 'node:readline';

const mode = process.env.FAKE_TC_MODE || 'ok';
const ADDRESS = `tc${'A'.repeat(24)}`;

const out = (v) => process.stdout.write(`${JSON.stringify(v)}\n`);

if (mode === 'garbage') {
  process.stdout.write('not json at all\n');
  out({ event: 'ready' }); // 缺字段
  out({ event: 'ready', address: 'http://nope' }); // 地址形状不对
  out({ event: 'ready', address: ADDRESS, extra: 1 }); // 多余字段
  out({ event: 'unknown', address: ADDRESS }); // 未知事件
  // 原型链成员：普通对象当字典查会命中 Object.prototype，修复前直接抛 TypeError 带崩进程
  out({ event: 'constructor' });
  out({ event: '__proto__' });
  out({ event: 'toString' });
}

let identity = `privkey:${'b'.repeat(64)}`;
let acked = false;

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }

  if (msg && msg.version !== undefined) {
    out({ event: 'persist', id: 'fix1', state: identity, allowedClients: [] });
    return;
  }

  if (msg && msg.command === 'ack') {
    acked = Boolean(msg.ok);
    if (acked) {
      out({ event: 'ready', address: ADDRESS });
      if (mode === 'exit') setTimeout(() => process.exit(0), 30);
    } else {
      out({ event: 'error', code: 'ack-failed' });
    }
    return;
  }

  if (msg && msg.command === 'pair') {
    out({
      event: 'pairing',
      address: ADDRESS,
      port: 48942,
      key: `privkey:${'c'.repeat(64)}`,
      proof: 'P'.repeat(43),
      expiresAt: Date.now() + 120000,
    });
    return;
  }

  if (msg && msg.command === 'setAllowed') {
    out({ event: 'error', code: `setAllowed:${(msg.allowedClients || []).length}` });
    return;
  }
});

// 父进程关掉 stdin 就退出（模拟真实助手的停止信号）
rl.on('close', () => process.exit(0));
