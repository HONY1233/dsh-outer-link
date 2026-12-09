#!/usr/bin/env node
/**
 * 假 tailcat CLI：只复现 `tailcat serve <port>` 的输出协议。
 *
 * 真二进制在 CI/别的机器上不一定有，测试不能靠它。这里只模拟我们依赖的两条事实：
 * 1. 地址打在 **stderr** 上，形如 `# 🐈 Server listening with new address: tc…`；
 * 2. 进程常驻不退（退出 = 隧道断了）。
 *
 * 环境变量：
 *   FAKE_TC_ADDRESS  要打印的地址（默认一个合法形状的固定串）
 *   FAKE_TC_QUIET=1  不打印地址（模拟起不来）
 *   FAKE_TC_EXIT=1   打印后立刻退出（模拟崩溃重拉）
 *   FAKE_TC_STDOUT=1 把地址打到 stdout（验证两条流都看）
 */
const address = process.env.FAKE_TC_ADDRESS || `tc${'Z'.repeat(60)}`;
const quiet = process.env.FAKE_TC_QUIET === '1';
const exitAfter = process.env.FAKE_TC_EXIT === '1';
const toStdout = process.env.FAKE_TC_STDOUT === '1';

// 参数形如：serve [--key=名] <port>。端口永远是最后一个参数。
const argv = process.argv.slice(2);
const port = argv[argv.length - 1] || '0';
const keyArg = argv.find((a) => a.startsWith('--key=')) || '(无 --key)';

// 把收到的参数回显一行，测试据此断言 --key 真的传下去了
process.stderr.write(`# argv ${JSON.stringify(argv)} key=${keyArg}\n`);

// 先打两行噪声：真 CLI 也会打 "# Selected bootstrap relay region …" 这种
process.stderr.write('# Selected bootstrap relay region 302, San Francisco\n');
process.stderr.write(`# Proxying port ${port} to 127.0.0.1:${port}\n`);

if (!quiet) {
  const line = `# 🐈 Server listening with new address: ${address}\n`;
  if (toStdout) process.stdout.write(line);
  else process.stderr.write(line);
}

if (exitAfter) {
  setTimeout(() => process.exit(1), 30);
} else {
  // 常驻：父进程 close() 时被杀
  setInterval(() => {}, 1000);
}

process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
