/**
 * 本机冒烟：不装插件、不动现网，直接把 3082 反向代理指向本机 dsh。
 *
 *   node scripts/dev-proxy.mjs            # 3082 → 3080
 *   PORT=3083 TARGET=3080 node scripts/dev-proxy.mjs
 *
 * 验证完 Ctrl-C 退出。
 */
import { createProxy } from '../lib/proxy.js';

const port = Number(process.env.PORT || 3082);
const targetPort = Number(process.env.TARGET || 3080);

const log = (level) => (msg) => console.log(`[${level}] ${msg}`);

const proxy = createProxy({
  port,
  targetPort,
  logger: { info: log('info'), warn: log('warn') },
});

const r = await proxy.start();
if (!r.ok) {
  console.error(`启动失败：${r.error && r.error.code ? r.error.code : r.error}`);
  process.exit(1);
}

console.log(`就绪：http://127.0.0.1:${r.port}/  →  127.0.0.1:${targetPort}`);
console.log('按 Ctrl-C 退出');

const shutdown = async () => {
  console.log('\n收尾中…');
  await proxy.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
