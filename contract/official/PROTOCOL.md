# 官方 `/api/` 契约基线（M1-02/M1-03）

> 目标契约文档；实现见 `lib/mobile-v1/official.js`、`lib/mobile-v1/official-host.js` 与 `test/mobile-v1/official.test.js`、`test/mobile-v1/official-host.test.js`。上游完整规格底稿缺失，未明确项保持标注，不自行补造。

## 入口与信封

- 一元入口仅 `POST /api/`；`GET /api/events.mux` 与 `GET /api/events.host` 返回 `426`，不提供 SSE 回退。
- 四象限 tag：`client-request` / `server-response` / `server-request` / `client-response`。
- `client-request`：`{ type, rpcId, method, payload }`；未知 method 在信封解析/分发返回 `bad-request`。
- `server-response`：`{ type, rpcId, result }`；`result` 为 `RpcResultT`：
  - `{ ok: true, value }`
  - `{ ok: false, error: { code, message, details } }`，`details` 为对象且必填。
- unary 默认超时 30s；`host.pickDirectory` 与 `command.execute` 不设时限。
- `/api/events.host` 仅宿主 BFF 消费；不进 APK、不生成 `ConnectionLine`/Dock 能力、不伪造成 BFF SSE。
- `server-request` 投影为请求帧 + 稳定 `rpcId` + 同一 Peer 回填；`client-response` 不注册同义 method。

## 上游差异登记

本地 `$HOME/deepseek-harness` 参考源码使用 `/api/remote.mux` 与 `ConnectionRpcResult`，未见 `RpcReceipt`/`rpc-map.ts` 与双 WS 分离；本契约按增补条文目标术语冻结，完整底稿取得后复核。

## 宿主桥接实现（2026-12-16 续四）

`official-host.js` 将基线接入 Node HTTP/Cordis webServer：可注入方法表（不自行编造约 50 方法全集；缺省仅提供 `host.describe` 就绪方法，`llm.balance` 不注册）、可选 `authorizeMethod` 钩子、`requireCookie` 六步 Cookie 校验（失败 401）、可选 `GET /` launch token 单跳兑换 303 + 属性 Cookie、`/api/events.mux` 与 `/api/events.host` 的 upgrade-only WebSocket（Cookie 校验、单调 `seq`、`server-request` 广播与 `client-response` 回填（调用方提供 peer 时校验同一 Peer）；HTTP GET/HEAD 返回 426）。

## 夹具

`fixtures/` 覆盖成功/失败 `RpcResultT`、四象限信封与 `details` 必填负例（由 `tools/validate_target_contract.py` 校验）。
