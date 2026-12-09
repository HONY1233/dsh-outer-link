/**
 * 默认配置与 Config schema。
 *
 * DEFAULTS 是 apply 内的运行时兜底（schema 缺字段时仍有一层保护）；
 * Config 是 cordis 加载期的校验 schema（官方推荐：配置错误在加载时响亮失败）。
 * 两者的默认值必须一致——`test/defaults.test.mjs` 与 install 自测负责盯住这一点。
 * `config/defaults.yml` 只是同样值的人类可读副本，插件不解析它。
 *
 * 顶层 import `@deepseek-ai/schemastery` 是**实测安全**的（2026-12-08，DSH 0.2.3-alpha.3）：
 * 1) 宿主 loader 对 link:/git:/tgz 安装都能解析 peer 声明的宿主包（不再是纯 Node 祖先链）；
 * 2) 即便解析失败，宿主的行为也只是跳过该行 + 警告（"N entry did not activate"），
 *    不再是旧版那种「插件 import 失败挂整棵树」——该结论来自最小 bundle 实验，
 *    推翻了本文件早期注释里的硬约束。见 DEVELOPMENT.md §4.2/§4.3。
 */

import Schema from '@deepseek-ai/schemastery';

export const DEFAULTS = Object.freeze({
  /** 代理监听端口：隧道 / 公网入口 / 局域网都打这个口，是唯一入口。 */
  proxyPort: 3082,
  /** 代理监听地址。默认只绑回环：隧道（Cloudflare / Tailcat）都从本机进，不需要对外。 */
  bindHost: '127.0.0.1',
  /**
   * dsh 本体地址。留空 = 自动跟随宿主 `ctx.webServer.host/port`；
   * 显式填写则覆盖（老配置里的 3080 仍按显式值处理）。
   */
  targetHost: '',
  /** 0 = 自动跟随宿主端口；宿主暴露后每次请求现读，换端口不用重启插件。 */
  targetPort: 0,
  /** 上游连不上（DROP）时不能永久挂住客户端；只覆盖「连接 + 响应头」阶段。 */
  upstreamTimeoutMs: 10000,
  /** SSE 保活间隔：25s 一帧注释；Cloudflare 实测 125s 左右回收空闲流。 */
  sseKeepaliveMs: 25000,
  /** SSE 保活总开关（排查时关掉，避免干扰字节流对比）。 */
  sseKeepalive: true,

  // ── 门禁（P1） ────────────────────────────────────────────────
  /**
   * 门禁总开关。**默认开**（安全默认）：经 3082 的一切请求都要 bearer token。
   * 只有本地排查才显式设 false —— 那等于把 dsh 敞开给任何能连到 3082 的人。
   */
  authEnabled: true,
  /** 配对票据有效期（秒）。方案 §3.2 的 `pair(ttl)` 默认 120。 */
  pairTtlSec: 120,
  /** bearer token 有效期（秒）。0 = 不过期（靠 reset-auth / revoke 控制）。 */
  tokenTtlSec: 0,
  /** 配对端点限流：窗口内最多几次。 */
  pairRateLimitWindowMs: 60000,
  pairRateLimitMax: 10,
  /** 状态目录名（相对 `~/.dsh/`）：放 tokens.json 与 reset-auth 开关。 */
  stateDirName: 'dsh-outer-link',
  /** 自有 API（`/dsh-outer-link/v1/*`）总开关。关掉就连配对也没有入口，仅用于排查。 */
  apiEnabled: true,

  // ── 线路（P1 归一，P2 起由 Tailcat 写入） ────────────────────────
  /**
   * 手动线路来源。键名与 `lib/lines.js` 的 `providerLinesOf` 一致。
   * 注意：**Cloudflare 固定域名不放这里**（方案 §4.5：它是 APK 默认入口，不进清单）。
   */
  lineSources: Object.freeze({}),

  // ── Tailcat（P2） ──────────────────────────────────────────────
  /**
   * 是否启用 P2P 通道。默认开：找不到二进制也只是这条通道不可用，
   * 不影响代理与门禁（`available:false`，其余照旧）。
   */
  tailcatEnabled: true,
  /**
   * P2P 驱动：
   * - `serve`（默认）上游 `tailcat serve <proxyPort>`：起服即给连接串，地址立刻可用，
   *   手机用官方 `tailcat forward <串> <port>` 接回来。**不需要自研协议**。
   * - `host`  dsh-mobile-plugin 的 `dsh-tailcat-host`：走配对窗口，地址要等手机配对后才有。
   */
  tailcatMode: 'serve',
  /** 原生 tailcat CLI 路径。空 = 自动找（配置 → 环境变量 → ~/.cache/dsh-flab/tailcat）。 */
  tailcatCli: '',
  /**
   * 固定身份名（`tailcat serve --key=<名>`）。
   *
   * 空串 = 每次现生成身份，**地址会随重启变化**，手机端每次都得重配。
   * 给了名字则首次自动 `genkey`，之后地址稳定不变（实测两次重启逐字节相同）。
   */
  tailcatKey: 'dsh-flab',
  /** 助手二进制路径（仅 host 模式）。空 = 自动找（配置 → 环境变量 → profile 平台包）。 */
  tailcatBinary: '',
  /** 手机配对时显示的电脑名。空 = 主机名。 */
  tailcatName: '',
  /** 助手身份与白名单的落盘文件名（相对状态目录）。 */
  tailcatStateFile: 'tailcat.json',
  /**
   * 配对窗口开关文件名（相对状态目录）：`touch` 它即开一个配对窗口。
   * 走文件而不是 HTTP —— 授权新设备进 P2P 网只能由坐在电脑前的人发起。
   */
  tailcatPairSwitch: 'tailcat-pair',
  /** 配对载荷落盘文件名（给 QR / 手输用），600。 */
  tailcatPairFile: 'tailcat-pairing.json',
  /** 配对窗口有效期（秒）。助手自己也会卡过期。 */
  tailcatPairTtlSec: 300,
});

/**
 * cordis 加载期校验用的 schema（index.js 会 re-export）。
 * 字段与 DEFAULTS 一一对应、默认值相同；数值范围来自各字段的实际用途：
 * - 端口 0 表示「让 OS 分配」（测试路径），正常部署用 3082；
 * - tokenTtlSec 0 = 永不过期（靠 reset-auth / revoke 控制）。
 */
export const Config = Schema.object({
  proxyPort: Schema.number().min(0).max(65535).default(DEFAULTS.proxyPort),
  bindHost: Schema.string().default(DEFAULTS.bindHost),
  targetHost: Schema.string().default(DEFAULTS.targetHost),
  /** 0 = 自动跟随 ctx.webServer.port（旧配置写 3080 也仍可用）。 */
  targetPort: Schema.number().min(0).max(65535).default(DEFAULTS.targetPort),
  upstreamTimeoutMs: Schema.number().min(100).default(DEFAULTS.upstreamTimeoutMs),
  sseKeepaliveMs: Schema.number().min(1000).default(DEFAULTS.sseKeepaliveMs),
  sseKeepalive: Schema.boolean().default(DEFAULTS.sseKeepalive),

  authEnabled: Schema.boolean().default(DEFAULTS.authEnabled),
  pairTtlSec: Schema.number().min(10).default(DEFAULTS.pairTtlSec),
  tokenTtlSec: Schema.number().min(0).default(DEFAULTS.tokenTtlSec),
  pairRateLimitWindowMs: Schema.number().min(1000).default(DEFAULTS.pairRateLimitWindowMs),
  pairRateLimitMax: Schema.number().min(1).default(DEFAULTS.pairRateLimitMax),
  stateDirName: Schema.string().default(DEFAULTS.stateDirName),
  apiEnabled: Schema.boolean().default(DEFAULTS.apiEnabled),

  // 键名与 lines.js 的 providerLinesOf 一一对应。缺一个键，用户配了也会被
  // schemastery 静默剥掉（此前只有 cfDomain + tailcatUrl，六条手动线路全不生效）。
  lineSources: Schema.object({
    manualLanUrl: Schema.string(),
    manualLanUrlName: Schema.string(),
    manualTcpUrl: Schema.string(),
    zeroNewsUrl: Schema.string(),
    frpUrl: Schema.string(),
    jdxbUrl: Schema.string(),
    jdxbTcpUrl: Schema.string(),
    tailcatUrl: Schema.string(),
  }).default(DEFAULTS.lineSources),

  tailcatEnabled: Schema.boolean().default(DEFAULTS.tailcatEnabled),
  tailcatMode: Schema.union(['serve', 'host']).default(DEFAULTS.tailcatMode),
  tailcatCli: Schema.string().default(DEFAULTS.tailcatCli),
  tailcatKey: Schema.string().default(DEFAULTS.tailcatKey),
  tailcatBinary: Schema.string().default(DEFAULTS.tailcatBinary),
  tailcatName: Schema.string().default(DEFAULTS.tailcatName),
  tailcatStateFile: Schema.string().default(DEFAULTS.tailcatStateFile),
  tailcatPairSwitch: Schema.string().default(DEFAULTS.tailcatPairSwitch),
  tailcatPairFile: Schema.string().default(DEFAULTS.tailcatPairFile),
  tailcatPairTtlSec: Schema.number().min(30).default(DEFAULTS.tailcatPairTtlSec),
});
