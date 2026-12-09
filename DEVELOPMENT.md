# dsh-outer-link 开发文档（官方组合包机制版）

> 面向后续维护与第三方贡献者。**本文只写可复跑、已验证的事实**；凡属推断都标注「推断」。
> 依据：本机 DSH CLI `0.2.3-alpha.3` 随包发布的用户/开发文档，以及 Desktop `0.2.3-alpha.4` 官方包 README。
> 最近一次核验：2026-12-09，回归 167/167（Node 26.13.1）、安装自测 27/27。

---

## 0. 先说结论

本插件是**一个标准的 DSH 组合包（bundle）**：`package.json` 声明 `dsh.bundle.patch`，
patch 插入一行指向自身的插件，入口导出 `name` + `apply(ctx, config)`。
安装走官方入口 `dsh plugin --profile <名> add <spec>`，**不要手写 profile 的 manifest**。

早期版本绕过了官方入口（自己 python 改 `package.json`、手工建软链），已纠正。
通读官方文档后又发现并修掉一个真 bug：资源清理用了根本不存在的 `dispose` 事件（详见 §5）。

---

## 1. DSH 组合包机制速览

### 1.1 两个 manifest，别混

| 概念 | 位置 | 声明 | 回答的问题 |
|---|---|---|---|
| **组合包（bundle）** | 我们写的 npm 包 | `dsh.bundle.patch` | 这个包贡献什么配置层？ |
| **profile** | `$DSH_HOME/profiles/<name>/` | `dsh.profile.bundles` | 这套配置由哪些组合包按什么顺序组成？ |

官方原话：**没有东西同时是两者**。我们的包是前者；`~/.dsh/profiles/web/package.json` 是后者，由 `dsh plugin` 维护。

### 1.2 配置层的合成顺序（权威，后应用的层按行胜出）

1. `dsh.profile.bundles` 列出的**各组合包 patch**，按列表顺序（`@deepseek-ai/dsh-base` 打头）；
2. profile 自己的 `cordis.patch.yml`；
3. home 级 `$DSH_HOME/cordis.patch.yml`（本机多 profile 共享）；
4. 每个 `--patch <path>` overlay，按 argv 顺序。

两条推论：

- **patch 替换目标行的整个 `config`，不是深度合并**。覆盖既有行时必须重述该行需要的每个键；
- 用户可以在自己 profile 的 `cordis.patch.yml` 里覆盖我们的行，无需改我们的包。

只读验证，不挂载进程：

```bash
dsh --profile web --dump-config | grep -A7 'id: dsh-outer-link'
dsh --profile web --dump-default-config   # 去掉用户层与 --patch
```

`--dump-config-schema` 会**导入组合树里插件声明的 schema 并执行可信代码**，不是沙箱；
只对信任的 profile 跑。本机实测它对整个 web profile 返回 rc=1（其它插件的诊断），
但输出里正常包含 `dsh-outer-link`，说明本插件不导出 `Config` 是被接受的（见 §4.3）。

### 1.3 组合包的识别条件

`package.json` 里必须有：

```json
"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
```

`patch` 可以是单个路径，也可以是**有序路径列表**（官方 `dsh-web-app` 就是 5 个文件）。
没有 `dsh.bundle` 的包仍可安装，但只是普通依赖：`dsh plugin` 会警告、不激活任何层；
`plugin_manager` 则直接以 `not-bundle` 撤销安装。

---

## 2. 本插件的包结构

```
plugin/                          # 组合包根
├── package.json                  # dsh.bundle.patch / engines / bin / files / exports
├── cordis.patch.yml               # 唯一一层 patch：插入自身这一行
├── locale/
│   ├── en.json                    # meta.title / meta.description（插件页展示）
│   └── zh.json
├── lib/
│   ├── index.js                  # apply(ctx, config)：唯一入口
│   ├── proxy.js                  # 3082 反向代理 + WS upgrade + SSE 保活
│   ├── auth.js / ticket.js / pair.js / api.js
│   ├── tailcat-serve.js          # P2P 主用（官方 tailcat serve）
│   ├── tailcat.js                # P2P 备用（dsh-tailcat-host 助手）
│   ├── lines.js / status.js / probe.js / routes.js / defaults.js
├── scripts/
│   ├── pair.mjs                  # bin: dsh-outer-link-pair（--bundle 出一条串）
│   ├── doctor.mjs                # bin: dsh-outer-link-doctor（七层体检）
│   ├── verify-live.mjs            # 现网 20 项验收
│   └── dev-proxy.mjs / dev-smoke.mjs
├── install.sh / uninstall.sh     # 仅离线/桌面端兜底，不进 npm 包
├── test/                         # node:test 167 项 + install.test.sh 27 项
└── config/defaults.yml           # 默认值的人类可读副本（插件不解析）
```

### 2.1 `package.json` 逐字段

| 字段 | 当前值 | 官方要求 / 说明 |
|---|---|---|
| `name` / `version` | `dsh-outer-link` / `0.1.0` | 必填 |
| `type` | `module` | 官方示例一致 |
| `main` / `exports` | `lib/index.js` + `./locale/*.json` | `exports` 需开 locale 通配，插件页才能读展示文本 |
| `dsh.bundle.patch` | `./cordis.patch.yml` | **必须**，见 §1.3 |
| `engines.node` | `>=22` | 双版本实测 22.14.0 / 26.13.1 |
| `engines.dsh` | `^0.2.3-alpha.3` | 见 §7；实测 `dsh plugin add` 放行 |
| `bin` | `dsh-outer-link-pair`、`dsh-outer-link-doctor` | 官方不禁止；复制安装由 `install.sh` 在 `~/.local/bin` 建包装 |
| `files` | `lib`、`config`、`locale/*.json`、`scripts/pair.mjs`、`scripts/doctor.mjs`、patch、NOTICE、README（**不含** install.sh/uninstall.sh） | 打包发布必须逐项核对真实 packed list |
| `peerDependencies` / `devDependencies` | 无 | 我们没有要与宿主共享实例的 dsh 包 |
| `dsh.client` | 无 | 纯 Host 插件，不注入 Web UI |
| `dsh.bundle.platforms` | 无 | 见 §11 偏差清单 |

依赖声明规则（官方）：要与宿主共享实例的 dsh 包**同时**放 `peerDependencies` + `devDependencies`；
第三方依赖与无状态工具包放 `dependencies`。本插件只放一个：`qrcode`（纯 JS，无原生依赖），
用来把配对串渲染成二维码 PNG —— 系统 `qrencode` 在多数机器上没装，缺它扫码就退化成复制 336 个字符。
除此之外**没有其它运行时依赖**，`lib/index.js` 顶层不 import 任何第三方包。

---

## 3. `cordis.patch.yml`

```yaml
- insert:
    - id: dsh-outer-link
      name: 'dsh-outer-link'
      config:
        proxyPort: 3082
        targetHost: ''
        targetPort: 0
        sseKeepaliveMs: 25000
```

要点：

- 顶层是 **YAML 数组**，元素是 `{ insert: [rows] }`。写成裸包名列表**不报错但永不加载**——这是早期踩过的坑；
- **`id` 必须显式写**。不写 id 的行每次读取都会生成新 id，配置文件任何编辑都会被当成「删除+新增」而重新挂载；
- `name` 是包标识符（不是相对源码路径），Node 才能从已安装位置解析；
- **`targetHost`/`targetPort` 留空**（`''`/`0`）= 跟随 `ctx.webServer`。写死 `127.0.0.1:3080` 会在宿主换端口时 502：桌面端实测跑在 `127.0.0.2:45453`，插件却去连 3080，`/v1/status` 的 `layers.upstream` 也会显示 3080。
- 其它可用字段：`disabled`、`inject`、`intercept`、`isolate`、`group: true` + `cordis:group`、`cordis:include`、`!!js` 表达式（**不是 `!js`**）。本插件都不需要。

### 3.1 配置从哪来

两层合并，顺序固定：

```
patch 行里的 config  →  lib/defaults.js 的 DEFAULTS 兜底
        （整体替换）        （apply 内 {...DEFAULTS, ...config}）
```

`config/defaults.yml` 只是给人看的副本，**插件不解析它**（为了不引 js-yaml）。

**覆盖时要小心**：官方 patch 是「整行 config 替换」。如果用户在自己 profile 的 patch 里写

```yaml
- id: dsh-outer-link
  config: { proxyPort: 3182 }
```

我们原 patch 里那 4 个字段会**全部丢失**，未写的由 `DEFAULTS` 补。当前这 4 个值恰好都等于默认值，
所以覆盖是安全的；**一旦往 bundle patch 里加了非默认值，就必须同步提醒用户重述**。

---

## 4. 插件入口与生命周期

### 4.1 导出形式

`lib/index.js` 用官方的第一种形式（不可与其它形式混用）：

```js
export const name = 'dsh-outer-link';
export function apply(ctx, config) { /* ... */ }
```

可选 `export const inject = [...]`（我们不依赖任何服务，所以没有）、`export const Config`（见 §4.3）。

### 4.2 顶层 import 的边界（2026-12-08 实测更新）

**早期结论「顶层 import 失败会挂整棵插件树」已经不成立。** 用最小 bundle 实验
（一个正常 bundle + 一个顶层 `import "no-such-package"` 的坏 bundle，隔离 profile）实测：

- 坏 bundle：`dsh: warning: 1 entry did not activate` + `failed to import: Cannot find package ...`，
  **服务器照常起**，好 bundle 正常加载（进程活着到超时被杀）；
- 也就是说旧版的灾难行为（`plugin tree failed to load` 全树挂掉）已被宿主改为「跳过该行 + 警告」。

另一个相关实验：插件顶层 `import "@deepseek-ai/schemastery"`（宿主提供、本包只做 peer 声明、
无本地依赖）在 **link: 软链 / git clone / tgz** 三种安装形态下都能解析成功——宿主 loader
有自己的解析机制，不再是纯 Node 祖先链。

因此当前约束是：

1. 宿主 peer 包（`@deepseek-ai/schemastery`）可以进顶层（`defaults.js`，供 `Config` schema）；
2. **第三方 npm 包仍然不进顶层**——跳过该行的代价是「插件静默失效」，用 try/catch 推迟到
   `apply()` 内还能给降级路径，比顶层 import 更稳；
3. `apply()` 内部的逐块兜底不变。

`apply()` 内部采用 `mount(label, fn)` 逐块兜底：任何一块挂载失败只记日志，不影响其它块，
也不阻塞 dsh 启动。`proxy.start()` 是异步的，`apply` 不 await。

### 4.3 `Config` schema（已实现）

官方推荐插件导出 Schemastery schema，加载时校验并填充默认值；配置错误在**加载期响亮失败**。
早期版本因为「顶层 import 三方包会挂整树」的（过时）结论而不做；两个实验推翻该结论后已实现：

```js
// lib/defaults.js：schema 与 DEFAULTS 同源
export const DEFAULTS = Object.freeze({ ... });
export const Config = Schema.object({
  proxyPort: Schema.number().min(0).max(65535).default(DEFAULTS.proxyPort),
  tailcatMode: Schema.union(['serve', 'host']).default(DEFAULTS.tailcatMode),
  // ...25 个字段与 DEFAULTS 一一对应
});
// lib/index.js：官方约定的导出形式
export const Config = ConfigSchema;
```

- `package.json`：`peerDependencies` + `devDependencies` 声明 `@deepseek-ai/schemastery`；
  devDep 供本地测试，peer 由宿主运行时提供（pack 清单已核对不含它）；
- **挂载期校验实测**：隔离 profile 用 `--patch` 注入 `tailcatMode: "bogus"`，启动日志得到
  `ValidationError: invalid config: - $.tailcatMode expected "serve" | "host" but got "bogus"`，
  服务器照常起、只跳过本行——官方「配置错误要响亮」原则成立；
- **宽容转换是 Schemastery 的设计**：`--dump-config` 阶段 `stateDirName: 123` 不会被拒
  （number→string 自动转换），`--dump-config-schema` 也不做挂载期校验——这两条路径
  看不到 ValidationError 不代表 schema 没生效，以真实启动日志为准；
- `DEFAULTS` 保留为 apply 内的第二层兜底，数值与 schema default 一致。

### 4.4 资源清理：`ctx.effect`（曾是真 bug）

官方要求：`Register every resource inside apply with ctx.effect or ctx.on and return its cleanup`。
Cordis 的 Fiber 状态机是 `PENDING → LOADING → ACTIVE → UNLOADING → DISPOSED`，
`apply` 抛异常进 `FAILED`；`ctx.on` / `ctx.effect` / `ctx.plugin` 等注册在卸载时自动撤销。

**我们曾经写的是 `ctx.on('dispose', dispose)` —— 这是错的。**
查当前 `@deepseek-ai/cordis` 源码：它只 emit `internal/*` 事件（`internal/plugin`、`internal/status`、
`internal/commit`、`internal/service`、`internal/dispatch`），**没有 `dispose` 事件**。
也就是说清理函数从未被调用过，HMR / 卸载后 3082 仍被旧实例占着——
这正是此前「进程活着但 3082 再也不通」的真根因（当时只加了 EADDRINUSE 重试兜底，没治本）。

现在：

```js
const dispose = () => {                 // 返回 Promise，让框架等到端口真正关掉
  if (singleton === null || singleton.proxy !== proxy) return;
  singleton = null;
  status?.stop(); pairSwitch?.stop();
  return Promise.all([tailcat?.close(), proxy.stop()]).then(() => logger.info('已停止'));
};
if (typeof ctx.effect === 'function') ctx.effect(() => dispose);
else ctx.on?.('dispose', dispose);      // 老宿主兜底，不依赖
```

`test/lifecycle.test.mjs` 用 mock ctx 断言：必须走 `effect`、不得走 `ctx.on`、
dispose 后单例释放、随后能重新 apply。

### 4.5 单例与 HMR 边界

- `singleton` 是**进程级**变量，重复 apply 不重复监听；`_resetForTest()` 仅供测试。
- `dispose` 会清掉单例，因此 HMR（卸载旧 → 载入新）能正确重建，不会再抢端口。
- 但 **HMR 不等于改代码就生效**：官方 `dsh-base` 的 hmr 行 `config.root: []` 表明
  「profile 配置变更默认重载，**模块根目录需显式 opt-in**」。本机实测结论一致：
  **改 `lib/` 之后必须重启 `dsh web`**，热重载只追配置文件。
- 官方还提醒：`dsh-hmr` 需要 `cordis-plugin-logger-console` + `cordis-plugin-timer`；
  缺 timer 会静默停在 `PENDING`，没有任何提示。

---

## 5. 安装、卸载、更新、发布

### 5.1 官方入口（唯一正确的登记方式）

```bash
dsh plugin --profile web add link:/abs/path/to/plugin     # 登记 + 自动写 bundles
dsh plugin --profile web remove dsh-outer-link            # 一并清依赖/bundles/node_modules/lock
dsh plugin --profile web why dsh-outer-link
```

`dsh plugin` 把参数转发给 profile 目录里的 pnpm，并额外做：

- `withFileLock(profile/package.json)` + 原子写；
- 把包名追加进有序的 `dsh.profile.bundles`（「安装新组合包默认启用」）；
- 安装前版本兼容检查（§7）；
- 失败时恢复 `package.json` 与 `pnpm-lock.yaml`；
- 未声明 `dsh.bundle` 的包以 `not-bundle` 撤销。

**实测**（隔离 `DSH_HOME`）：`add` 后 bundles 自动变成
`["@deepseek-ai/dsh-base", "dsh-outer-link"]`；`remove` 后只剩 base。

### 5.2 `install.sh` / `uninstall.sh` 还做什么

官方不管这三件，脚本才保留：

1. 把包复制到 `~/.dsh/bundles/dsh-outer-link`（普通用户没有源码 checkout）；
2. 装 tailcat 原生二进制（sha256：远程 `checksums.txt` 优先，0.8.0 三架构哈希内置兜底；失败只降级 P2P）；
3. 在 `~/.local/bin` 建 `dsh-outer-link-pair` / `dsh-outer-link-doctor` 包装。

外加装完 `--dump-config` 断言；不通过就官方 `remove` 回滚并非 0 退出。
`uninstall.sh` 默认 dry-run，先官方 `remove`，再用 python 幂等兜底（dsh 坏掉时也要能卸）。

三个脚本调用 pnpm 的细节（都是踩过的坑）：

- `curl` 必须带 `--max-time`，只给 `--connect-timeout` 会在「连接建立但不返数据」时无限挂；
- pnpm 加 `</dev/null`，避免任何交互等待；
- 输出重定向到**文件**而不是 `$( )`，避免子进程继承 fd 导致调用方读不到 EOF。

### 5.3 Web 插件页 / `plugin_manager`

`plugin_manager` 的动作全集：
`list_plugins`、`list_bundles`、`set_plugin`、`set_bundle`、`install_bundle`、
`remove_bundle`、`list_version_exemptions`、`set_version_exemption`。
每个操作需要 `danger-full-access` 或本次批准；改动影响该 profile 全部会话并持久化。

结果语义：`failed` 要诊断；`overridden` 表示更高优先级层胜出；`restart-required`
（`restartReason: no-hmr`）表示未生效；有 HMR 时对已 enabled 的行再 `set_plugin enabled: true`
可触发重组合。`install_bundle` 对已安装 spec 返回 `already-installed` 且不重载。

### 5.4 发布（npm 主线）

```bash
npm adduser                 # 一次性
npm pack --dry-run          # 核对 packed list：28 个文件、不含 install.sh
npm publish --access public
npm view dsh-outer-link version
```

用户侧与 `dshmarket` 完全同构：`dsh plugin add dsh-outer-link`（Plugin Manager 同款）。

| 方式 | 命令 | 注意 |
|---|---|---|
| **npm（主线）** | `npm publish` → `dsh plugin add dsh-outer-link` | 没有构建步骤，`lib/` 即产物；`engines.dsh` 由 DSH 安装时校验 |
| tarball（离线） | `npm pack` → `dsh plugin add file:/abs/dsh-outer-link-0.2.0.tgz` | GitHub Release 附件 |
| git（无账号） | `dsh plugin add github:HONY1233/<repo>#v0.2.0` | 仓库根必须就是本包（`package.json` 在根），否则 pnpm 读不到 |

插件市场索引（`format: 1` JSON）是「让别人在发现页看到」的另一条通道：
`versions[].engines.dsh` 应与包自身一致，DSH 安装时会再检查一次。

---

## 6. 版本、平台与展示元信息

### 6.1 `engines.dsh`

官方规则（多份文档 + 升级指南一致，本机 `0.2.3-alpha.3` 属「已强制检查」的版本）：

- **有 `engines.dsh` 时它单独决定**，`@deepseek-ai/dsh*` peer 依赖被忽略；
- 没有时，逐个检查 `@deepseek-ai/dsh` / `dsh-*` peer 范围；两者都不声明则任意版本可加载；
- 预发布参与匹配：运行 `0.2.2-alpha.2` 时 `^0.2.2` 会**拒绝**，`^0.2.2-alpha.2` 才接受；
- 空/无效/`workspace:` 范围拒绝所有版本；非字符串使 manifest 畸形；
- 拒绝码 `incompatible-version`，附 `runtimeVersion` 与 `requirements`；
- 精确豁免存 profile 的 `compatibility.json`，CLI 是 `dsh plugin allow-version <pkg@ver> --dsh-version <v> --accept-risk`；**插件和 DSH 升级都不继承豁免**。

当前值 `^0.2.3-alpha.3` 已用真实 `dsh plugin add` 验证放行。
`dsh-package-manifest` 那份 README 说「不强制检查 engines.dsh」是**过时的**
（升级指南说明这是 v0.2.1-alpha.3 的旧行为），不要以它为准。

### 6.2 展示元信息

`locale/en.json` / `locale/zh.json` 提供 `meta.title` + `meta.description`；
`exports` 开 `./locale/*.json`，`files` 收录。缺字段会回退到 `package.json` 的
`name` / `description`，缺图标用面板默认插画。详情页在没有 `meta.detail` 时回退 README。

`icon` / `meta.detail` 目前**没有**：图标 ≤256 KiB（SVG/PNG/JPEG/WebP）且必须留在包内；
`meta.detail` 若写了却畸形，详情页会显示失败 + Retry 而**不回退 README**，所以宁缺毋滥。

`dsh.bundle.platforms` 可含 `wsl`；`linux` 仍允许所有 Linux Host。见 §11。

---

## 7. 本插件自有设计（与官方机制无关，但维护者必须知道）

| 层 | 内容 |
|---|---|
| 入口 | 3082 **固定 HTTP 反向代理**，唯一入口；不设独立 TCP ingress；`targetPort()` 每次现读解决端口漂移 |
| 门禁 | 只认 bearer token，**不读 `remoteAddress`**（取消 loopback 特权直通）；`reset-auth` 物理开关吊销全部凭据 |
| 票据 | 无状态 HMAC，密钥落 `~/.dsh/dsh-outer-link/secret`（0600）；CLI 与常驻进程读同一份，不需要 IPC；一次性靠 `flag:"wx"` 原子占位防并发重放；顺序是「验票 → 校验公钥 → 才消费」 |
| 自有 API | `/dsh-outer-link/v1/{pair,health,lines,status,revoke}` + 滑动窗口限流；前缀命中不转发上游 |
| 根级探活别名 | `/health`、`/healthz`、`/livez`、`/readyz` **免鉴权返回 200**，响应体与 `/v1/health` 一致。**必须在门禁之前接管**：否则外部监控默认探 `/health` 拿到 401，会判成「服务挂了」。接管前提是上游 DSH 对这些路径全是 404（2026-12-09 实测 3080），不抢路由 |
| WS / SSE | WS upgrade 走 `upgrade` 事件、不进 `handleHttp`，必须单独判本地前缀；上游超时只覆盖「连接+响应头」，响应体不设空闲超时；SSE 25s 保活 |
| P2P | 默认 `tailcat serve --key=dsh-flab <proxyPort>`，起服即给 `tc…` 地址并进 `/v1/lines`；固定身份保证地址跨重启不变；`host` 模式（dsh-tailcat-host + 配对窗口）为备用 |
| 端口语义 | 3080 是 dsh 本体（官方默认），**3082 是我们加的代理**，官方文档只会写 3080，别照抄 |
| APK | 纯 Java WebView + 字节层本地加头代理（只改请求头、body 双向穿透），tailcat 官方 android/arm64 二进制以 `.so` 打包 exec；未真机验证 |

状态目录 `~/.dsh/dsh-outer-link/`：`tokens.json`、`secret`、`used/`、`reset-auth`、
`tailcat-pair`（开关）、`tailcat-pairing.json`（600，配对载荷）。
`/v1/status` 只回**免密摘要**，绝不把 `key/proof/address` 放进 HTTP 响应。

---

## 8. 测试与验收

```bash
cd plugin

# 单元测试（零第三方依赖，node:test）
~/.agent/tools/nvm/versions/node/v26.13.1/bin/node --test test/*.test.mjs   # 162 项
~/.local/opt/node22/bin/node --test test/*.test.mjs                          # 162 项

# 安装链路（临时 HOME，不碰 ~/.dsh；末尾有真 HOME 的 sha256 护栏）
bash test/install.test.sh                                                    # 27 项

# 现网验收（20 项：health / 身份 / 门禁 / 开票 / 兑换 / 重放 / 代理 / 吊销 / tailcat）
node scripts/verify-live.mjs

# 七层体检
~/.local/bin/dsh-outer-link-doctor
```

覆盖要点：票据跨进程验签与重放、`expiresAt` 秒→毫秒、助手未就绪时开关保留、
status 免密摘要、`pair --bundle` 反解可用并吊销、`tailcat serve` 固定身份、
EADDRINUSE 有界重试、`ctx.effect` 生命周期、安装回滚与开发软链保护。

**纪律：每完成一步先测试验收，再找问题并解决，最后复验。** 未验证不写「已完成」。

---

## 9. 与官方规范的偏差清单（2026-12-08 晚间复核，诚实版）

| 项 | 官方 | 本插件 | 判定 |
|---|---|---|---|
| `dsh.bundle.patch` / patch 格式 / 显式 `id` | 必须 | 有 | ✅ 合规 |
| `name` + `apply(ctx, config)` 导出 | 必须 | 有 | ✅ 合规 |
| 资源清理用 `ctx.effect` | 必须 | **已修并实测**（原 `ctx.on('dispose')` 是 bug；HMR 重组两轮 tailcat pid 各换一次、3082 零中断） | ✅ 合规 |
| `engines.dsh` | 推荐 | `^0.2.3-alpha.3`，实测 add 放行 | ✅ 合规 |
| `locale` 展示 meta + exports/files | 插件页需要 | en/zh 已补 | ✅ 合规 |
| `Config` Schemastery schema | 可选、推荐 | **已实现**（25 字段；挂载期校验实测：`tailcatMode: bogus` → `ValidationError`，服务器照常起） | ✅ 合规 |
| `icon` | 可选 | `icon.svg`（36×36，已核无 text/style/远程引用） | ✅ 已补 |
| `meta.detail` | 可选 | `docs/DETAIL.{md,zh.md}` 单行图 + `preview.svg`（640×300 无文字拓扑） | ✅ 已补 |
| 打包核验 | 发布前必须核对 packed list | `pnpm pack` 30 项全核对（NOTICE 已补进、schemastery 未混入） | ✅ 已做 |
| **插件页渲染验证** | 无浏览器控制时如实报告 | **未验证**——只有本地模拟渲染，插件页内实际显示效果未确认 | ⚠️ 如实标注 |
| `dsh.bundle.platforms` | 可选（可含 `wsl`） | 未声明（HTTP 代理跨平台，tailcat 缺失自动降级） | ⚠️ 有意不声明 |
| `peerDependencies` + `devDependencies` | 共享宿主实例时必须 | `@deepseek-ai/schemastery` 已声明 | ✅ 合规 |
| `dsh.client` / `inject` / `group` / `!!js` | 视场景 | 无 | ✅ 合规（纯 Host、不依赖服务） |
| 进程级 `singleton` | 官方无此概念 | 有 | 项目自有；与 `ctx.effect` 配合，防重复 apply |

---

## 10. 迁移与后续路线（2026-12-08 晚间更新）

1. **现网已迁移到官方登记**：`dsh plugin --profile web add link:...` 执行完毕，
   spec 被官方工具改写为 `link:/home/qtt19/projects/DSH-Flab/plugin`（绝对路径），
   bundles 保留、lock 一致、verify-live 16/16。备份在 `~/.dsh/profiles/web/.backup-migrate-*`。
2. **重启才生效**：`lib/` 改动不追 HMR，改完必须重启 `dsh web`（Config schema 那轮改动同样如此）。
3. **分发（已验证的结论）**：
   - **tarball**：`pnpm pack` → `dsh plugin add ./dsh-outer-link-0.1.0.tgz` 隔离 profile 全流程实测通过
     （安装/自动登记/dump-config 命中/locale·icon 随包/remove 干净）；
   - **git 子目录**：`git+file:///<repo>#path:plugin` 语法实测通过（bundles 自动登记、dump-config 命中）；
     push 到 GitHub 后 `dsh plugin --profile web add "github:HONY1233/DSH-Flab#path:plugin"` 即免账号分发
     （纯 JS 无 prepare 脚本，不需要 allowBuilds 授权）；
   - **npm**：包名 `dsh-outer-link` 未被占用（E404 实查）；本机未登录 npm（`npm whoami` → ENEEDAUTH，
     且 registry 指向 npmmirror 镜像不能 publish）。发布命令：
     `npm login`（官网授权）→ `pnpm publish --registry https://registry.npmjs.org` → 真实 registry 路径实测 add。
4. **本轮已补齐**：icon、`meta.detail`、`Config` schema（含两个 loader 行为实验的结论，见 §4.2/§4.3）。
5. 与插件代码无关但仍挂着：`dsh.flab.bid` 隧道未常驻（530）、APK 未真机验证、插件页渲染未验证（无浏览器控制）。

---

## 11. 常见故障对照

| 现象 | 概率最大的根因 | 一条命令定位 |
|---|---|---|
| 装完什么都没发生 | `dsh.profile.bundles` 没写（早期手写版） | `dsh --profile web --dump-config \| grep dsh-outer-link` |
| health 200 但配对恒 `bad-ticket` | 改了 `lib/` 没重启，跑的是旧模块 | 重启 `dsh web`，看 `status` 里有没有 `tailcat` 层 |
| 改代码后 3082 再也不通 | 旧实例 dispose 没执行（已修）；或 HMR 抢端口 | `ss -ltnp \| grep 3082` |
| 匿名访问 3082 拿到 200 | `authEnabled` 被关 | `dsh-outer-link-doctor`（门禁在拦那一行） |
| 公网 502 / 530 / 1033 | cloudflared 隧道没连 | `curl -s -o /dev/null -w '%{http_code}' https://<域名>/dsh-outer-link/v1/health` |
| 公网 `/health` 回 401（误判成挂了） | 插件版本旧、没有根级探活别名；或改了 `lib/` 没重启 | `dsh-outer-link-doctor` 看「根级 /health」那一行 |
| `incompatible-version` | `engines.dsh` 与运行版本不符 | `dsh --version` 比对 `package.json` |
| 插件页显示裸包名 | `locale/*.json` 没被打包 / `exports` 没开 | `node -e "..."` 读 locale + 核对 packed list |
| profiles 全挂、`plugin tree failed to load` | 顶层 import 了解析不到的第三方包 | 检查 `lib/index.js` 的 import 列表 |

---

## 12. 参考文档（本机绝对路径，均已通读或核验）

**主线（DSH CLI `0.2.3-alpha.3` 随包文档）**

- `.../@deepseek-ai/dsh/docs/user/develop/basic/publish.zh.md` — 组合包 manifest、patch、四层顺序、安装、三种发布方式
- `.../docs/user/develop/basic/config.zh.md` — `Config` schema 与默认值
- `.../docs/user/develop/framework/index.zh.md` — Fiber 状态机、`ctx.effect`、dispose、HMR
- `.../docs/cordis-tutorial/06-composition-and-hmr.zh.md` — `id` / `disabled`、HMR 前置条件、PENDING 静默失败
- `.../docs/user/guide/plugin-market.zh.md` — 插件索引 format 1 与发布
- `.../@deepseek-ai/dsh/README.zh.md` — CLI 入口、层顺序、schema dump 安全性

**运行时规则真源（Desktop `0.2.3-alpha.4` 包级 README）**

- `.../@deepseek-ai/dsh-plugin-manager/README.zh.md` — 安装/卸载/更新、版本豁免、HMR 差异、失败行为
- `.../@deepseek-ai/dsh-app-boot/README.zh.md` — 组合模型、`engines.dsh`、`platforms`、runtime resolution
- `.../@deepseek-ai/dsh-hmr/README.zh.md` — 重组合串行队列、import 失败不恢复旧版本
- `.../@deepseek-ai/dsh-package-manifest/README.zh.md` — manifest 类型（注意其「不检查 engines.dsh」的说法已过时）

**实战清单与模板（`dsh-agent-preset/skills/dsh-doc/`）**

- `references/host-plugin.md` — 展示元信息、Host 导出形式、`plugin_manager` 结果语义
- `references/composition-reference.md` — patch 方言（`insert` / config 整体替换 / `!!js`）
- `references/dsh-version.md` — `engines.dsh` 精确规则
- `templates/decoration/`、`templates/mcp/` — 最小可安装 bundle 的真实样例

**不可用的链接**：README 里大量 `../../../.agents/notes/implemented/...` 指向 monorepo 内部笔记，
npm 包里没有；本机 `/home/qtt19/.agents/` 只有通用技能，没有这些笔记。CLI 的
`reference/README.zh.md`（schema dump 安全性）也未随包发布，替代材料是
`dsh-app-boot/README.zh.md` 与 `dsh/src/dump-config-schema.ts` 的注释。
