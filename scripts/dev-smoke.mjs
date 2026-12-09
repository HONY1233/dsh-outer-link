/**
 * P1 真实链路冒烟：不装插件、不动现网、不碰 ~/.dsh。
 *
 *   node scripts/dev-smoke.mjs                 # 3082 → 本机 dsh 3080
 *   PORT=3083 TARGET=3080 node scripts/dev-smoke.mjs
 *
 * 会在临时目录建凭据库（不写 ~/.dsh），跑完自动清理。
 * 退出码 0 = 全部通过；非 0 = 有失败项（打印明细）。
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApi, createRateLimiter } from '../lib/api.js';
import { createAuthManager, createGuard } from '../lib/auth.js';
import { providerLinesOf } from '../lib/lines.js';
import { createPairing } from '../lib/pair.js';
import { probeUpstream } from '../lib/probe.js';
import { createProxy } from '../lib/proxy.js';
import { createStatus } from '../lib/status.js';

const PORT = Number(process.env.PORT || 3082);
const TARGET = Number(process.env.TARGET || 3080);
const TARGET_HOST = process.env.TARGET_HOST || '127.0.0.1';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-owl-smoke-'));
const results = [];

function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

function req(port, method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const r = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: urlPath,
        headers: {
          ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          let json = null;
          try {
            json = JSON.parse(buf.toString('utf8'));
          } catch {
            /* not json */
          }
          resolve({ status: res.statusCode, headers: res.headers, buf, json });
        });
      },
    );
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// ── 组装 P1 全链路 ────────────────────────────────────────────────
const resetAuthPath = path.join(stateDir, 'reset-auth');
const auth = createAuthManager({ resetAuthPath, persistPath: path.join(stateDir, 'tokens.json') });
const pairing = createPairing({ ttlSec: 120, issueToken: (m) => auth.issue(m) });
const lineSources = { manualLanUrl: `http://${TARGET_HOST}:${PORT}/`, tailcatUrl: 'tcSmokeTest/' };
const getLines = () => providerLinesOf(lineSources);
const status = createStatus({ probe: () => probeUpstream({ host: TARGET_HOST, port: TARGET }) });
await status.check();

const api = createApi({
  auth,
  pairing,
  getLines,
  getStatus: () => status.get(),
  getInfo: () => ({ name: 'dsh-outer-link', version: 'smoke' }),
  rateLimiter: createRateLimiter({ windowMs: 60000, max: 50 }),
});

const proxy = createProxy({
  port: PORT,
  targetHost: TARGET_HOST,
  targetPort: TARGET,
  guard: createGuard({ enabled: true, verify: auth.verify }),
  localHandler: api,
});

const started = await proxy.start();
if (!started.ok) {
  console.error(`代理启动失败：${started.error && started.error.code ? started.error.code : started.error}`);
  fs.rmSync(stateDir, { recursive: true, force: true });
  process.exit(2);
}
console.log(`代理就绪 127.0.0.1:${started.port} → ${TARGET_HOST}:${TARGET}`);
console.log(`凭据目录（临时）：${stateDir}\n`);

try {
  // 1) 门禁：无凭据一律 401
  const anon = await req(PORT, 'GET', '/');
  check('无凭据访问 / → 401', anon.status === 401, `实际 ${anon.status}`);

  // 2) 伪造来源头不放行（替代 v1.1 的「adminToken」验收口径）
  const spoof = await req(PORT, 'GET', '/', {
    headers: { 'x-dsh-internal-tunnel': 'guess', 'cf-ray': 'fake-HKG', 'cf-connecting-ip': '1.2.3.4' },
  });
  check('伪造隧道来源头仍 401', spoof.status === 401, `实际 ${spoof.status}`);

  // 3) health 无凭据可达，且不泄漏
  const health = await req(PORT, 'GET', '/dsh-outer-link/v1/health');
  check(
    'health 200 且不泄漏',
    health.status === 200 && health.json && health.json.lines === undefined && health.json.tokens === undefined,
    `status=${health.status}`,
  );

  // 4) 配对
  const { ticket } = pairing.open({ label: 'smoke' });
  const paired = await req(PORT, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } });
  const token = paired.json && paired.json.token;
  check('配对成功并签发 43 字符 token', paired.status === 200 && typeof token === 'string' && token.length === 43);

  // 5) 票据重放被拒
  const replay = await req(PORT, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } });
  check('票据重放 → 401 used-ticket', replay.status === 401 && replay.json && replay.json.reason === 'used-ticket');

  // 6) 线路清单门禁
  const linesAnon = await req(PORT, 'GET', '/dsh-outer-link/v1/lines');
  check('/lines 无凭据 → 401', linesAnon.status === 401);

  const authHeader = { authorization: `Bearer ${token}` };
  const lines = await req(PORT, 'GET', '/dsh-outer-link/v1/lines', { headers: authHeader });
  const lineUrls = (lines.json && lines.json.lines ? lines.json.lines : []).map((x) => x.url);
  check(
    '/lines 带凭据 → 200 且 tc 尾斜杠保住',
    lines.status === 200 && lineUrls.includes('tcSmokeTest/'),
    `count=${lines.json && lines.json.count}`,
  );

  // 7) 状态语义
  const st = await req(PORT, 'GET', '/dsh-outer-link/v1/status', { headers: authHeader });
  check(
    '/status 带凭据 → checked=true, lines=[]',
    st.status === 200 && st.json && st.json.status.checked === true && Array.isArray(st.json.status.lines),
    `offline=${st.json && st.json.status && st.json.status.offline}`,
  );

  // 8) 敏感路径
  const sens = await req(PORT, 'GET', '/x%23/authAdminUnlock');
  check('敏感路径（编码 #）→ 403', sens.status === 403, `实际 ${sens.status}`);

  // 9) 带凭据真正打通到 dsh，且与直连字节一致
  const viaProxy = await req(PORT, 'GET', '/', { headers: authHeader });
  const direct = await req(TARGET, 'GET', '/', { headers: {} });
  const same = viaProxy.status === direct.status && sha(viaProxy.buf) === sha(direct.buf);
  check(
    '带凭据 / 与直连 dsh 状态码+body 哈希一致',
    same,
    `proxy=${viaProxy.status}/${sha(viaProxy.buf).slice(0, 12)} direct=${direct.status}/${sha(direct.buf).slice(0, 12)}`,
  );

  // 10) 未知 API 路由不转发
  const unknown = await req(PORT, 'GET', '/dsh-outer-link/v1/nope', { headers: authHeader });
  check('未知 API 路由 → 404 unknown-route', unknown.status === 404 && unknown.json && unknown.json.reason === 'unknown-route');

  // 11) 吊销
  const rev = await req(PORT, 'POST', '/dsh-outer-link/v1/revoke', { headers: authHeader });
  check('revoke 成功', rev.status === 200 && rev.json && rev.json.revoked === true);
  const afterRevoke = await req(PORT, 'GET', '/dsh-outer-link/v1/lines', { headers: authHeader });
  check('吊销后旧 token → 401', afterRevoke.status === 401);

  // 12) reset-auth 物理开关
  const again = pairing.open();
  const token2 = (await req(PORT, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket: again.ticket } })).json.token;
  const h2 = { authorization: `Bearer ${token2}` };
  check('重新配对后可用', (await req(PORT, 'GET', '/dsh-outer-link/v1/lines', { headers: h2 })).status === 200);

  fs.writeFileSync(resetAuthPath, '');
  check('reset-auth 后旧 token → 401', (await req(PORT, 'GET', '/dsh-outer-link/v1/lines', { headers: h2 })).status === 401);
  check('reset-auth 文件被消费删除', !fs.existsSync(resetAuthPath));
  check('凭据表已清空', auth.size() === 0);

  // 13) 上游探针
  const problems = await probeUpstream({ host: TARGET_HOST, port: TARGET });
  check('上游探针无问题', Array.isArray(problems) && problems.length === 0, JSON.stringify(problems));
} finally {
  await proxy.stop();
  try {
    status.stop();
  } catch {
    /* ignore */
  }
  fs.rmSync(stateDir, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  console.log('失败项：');
  for (const f of failed) console.log(`  - ${f.name}${f.detail ? `（${f.detail}）` : ''}`);
  process.exit(1);
}
console.log('冒烟通过');
process.exit(0);
