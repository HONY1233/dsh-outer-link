# 官方 method 锚点与特权集（M1-02/M5-05）

> 基线快照：`deepseek-ai/deepseek-harness` 提交 `a2981207b059fcc701806b31c0c141aa3e241374`（2026-08-11）的 `packages/host/apiproxy/src/api/rpc-map.ts`，即 `command.*` 迁出 API Proxy 前、含 `command.list`/`command.execute` 的最后一个快照；`RpcMethodMap` 共 **53** 个 unary 方法。`respond` 是 `client-response`，`events.mux`/`events.host` 是下行流，均不计入 method map。
>
> 机读基线：[`lib/mobile-v1/official-rpc-map.js`](../../lib/mobile-v1/official-rpc-map.js)。上游实际 method 键以该快照为准；增补条文中 `llm.listProviders` 等表述为概念别名（快照对应 `llm.providers`/`llm.models`/`llm.discoverModels`），实现不得另造同义 method。

## 1. 53 方法全集

| 域 | method keys |
|---|---|
| session（12） | `session.list`、`session.search`、`session.create`、`session.history`、`session.models`、`session.selectModel`、`session.rename`、`session.fork`、`session.prompt`、`session.attachment`、`session.updateQueue`、`session.cancel` |
| subagent（4） | `subagent.list`、`subagent.history`、`subagent.prompt`、`subagent.interrupt` |
| host（5） | `host.describe`、`host.pickDirectory`、`host.listDirectory`、`host.createDirectory`、`host.openPath` |
| workspace（6） | `workspace.list`、`workspace.create`、`workspace.rename`、`workspace.delete`、`workspace.insertSessionBefore`、`workspace.archiveSession` |
| command（2） | `command.list`、`command.execute` |
| skill（1） | `skill.list` |
| agentPreset（6） | `agentPreset.list`、`agentPreset.select`、`agentPreset.read`、`agentPreset.copy`、`agentPreset.openDocument`、`agentPreset.remove` |
| goal（6） | `goal.create`、`goal.edit`、`goal.pause`、`goal.resume`、`goal.complete`、`goal.clear` |
| settings（5） | `settings.describe`、`settings.openDocument`、`settings.update`、`settings.replace`、`settings.mutate` |
| credentials（3） | `credentials.describe`、`credentials.set`、`credentials.unset` |
| llm（3） | `llm.providers`、`llm.models`、`llm.discoverModels` |

## 2. 就绪、超时与特权集

| 项 | 快照依据 |
|---|---|
| 就绪 | `host.describe` 成功后才判定就绪；无 `protocolVersion` 字段 |
| 不设时限 | `host.pickDirectory` 与 `command.execute` 使用 caller/connection cancellation，不走 30s unary deadline（`fetch/client.ts` 的 `caller-signal-only`） |
| 未知 method | 在信封解析/分发阶段返回 `bad-request`；不设 not-implemented 兜底码，不复活 `llm.balance` |

| 档位 | scope | method | 附加条件 |
|---|---|---|---|
| 只读档 | `viewer`+ | `llm.providers`、`llm.models`、`llm.discoverModels`、`agentPreset.read`、`settings.describe` | 只回投影快照；不下发凭据/配置原文 |
| 交互档 | `admin` | `host.pickDirectory`、`host.openPath`、`agentPreset.copy`、`agentPreset.openDocument`、`agentPreset.remove` | 6 步验签 + 二次确认 + `requestId` 幂等 + 审计；`host.pickDirectory` 无时限 |
| 最高档（安全封装） | `admin` | `credentials.describe`/`credentials.set`/`credentials.unset`、`settings.update`/`settings.replace`/`settings.mutate` | 不透传任意字段，走 §8.3 封装；二次确认 + 审计 + `locked` 解释行 |

- `command.execute` 不在三档白名单，取消不产生 L4 pending；`events.host` 仅宿主 BFF 消费，不进 APK/lines/派生。
- `llm.balance` 不复活；手机端消费 BFF 余额快照端点，`supported:false` 弱化占位。
- 越档返回 `SCOPE_DENIED`；不显示 `details` 自由文本。
- 鉴权要素缺失整列拦截；回滚按整列回滚，不产生新 `releaseId` / `CONTRACT`。
