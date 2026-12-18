# P-04 目标契约索引（M1-08 过渡版）

> **状态**：目标契约骨架已建立（2026-12-16）；**用户决定 v2 统一并入 v1**，`/api/mobile/v1/*` 为唯一移动端点族（不再存在 `contract/v2/`）。本目录文件为迁移目标契约，根 `contract/PROTOCOL.md`/`openapi.yaml` 作为已同步的现行 v1 回归基线由 `contract/validate.py` 校验。上游完整规格底稿缺失项在 `official/rpc-methods.md` 与 `shared/*` 中显式标注“待补录”。

## 族与边界

| 族 | 路径 | 契约内容 | 校验 |
|---|---|---|---|
| 官方 | [`official/PROTOCOL.md`](official/PROTOCOL.md) · [`official/rpc-envelope.schema.json`](official/rpc-envelope.schema.json) · [`official/rpc-methods.md`](official/rpc-methods.md) · [`official/fixtures/`](official/fixtures) | `POST /api/` 四象限信封、`RpcResultT`/`details` 必填、`/api/events.mux` + `/api/events.host` 双下行、30s 超时例外、方法锚点与三档特权 | `python3 tools/validate_target_contract.py` |
| v1（唯一端点族） | [`v1/PROTOCOL.md`](v1/PROTOCOL.md) · [`v1/openapi.yaml`](v1/openapi.yaml) · [`v1/fixtures/`](v1/fixtures) | `/api/mobile/v1/*` 明确端点、统一能力门禁与 28 项冻结能力词表（`v1/features.json`）、文件分块/工作区约束、现行回归契约已同步为 v1 | 同上 + 根 `contract/validate.py` |
| 共享 | [`shared/capabilities.md`](shared/capabilities.md) · [`shared/errors.json`](shared/errors.json) · [`shared/redaction.json`](shared/redaction.json) · [`shared/gate-evidence.schema.json` · [`shared/gate-evidence-ledger.json`](shared/gate-evidence-ledger.json)](shared/gate-evidence.schema.json) · [`shared/release-manifest.schema.json`](shared/release-manifest.schema.json) | 只读诊断位/能力位、错误码唯一映射、单一 tap 脱敏、机读门禁证据 schema、release manifest 字段 | 同上 |

## 过渡规则

1. 根 `contract/PROTOCOL.md`、`contract/openapi.yaml`、`contract/events.schema.json`、`contract/fixtures/` 已统一为 v1 语义（`capabilities.proto=1`、`/api/mobile/v1/*`），`python3 contract/validate.py` 必须继续通过。
2. 目标契约变更需同步 `lib/mobile-v1/` 对应模块与测试；统一 v1 能力位以 `v1/features.json` 冻结的 28 项已发布名称为唯一词表，不自行编造新能力位；其余未确认项显式标注“待上游完整规格底稿”。
3. 兼容窗口：原 v2 标识已统一改为 v1，旧 v1 路由/回退入口已剔除；历史字段废弃保留 ≥ 2 个 `releaseId` 的规则由 `shared/release-manifest.schema.json` 与 `lib/mobile-v1/release-train.js` 约束。

## 校验命令

```sh
python3 contract/validate.py
python3 tools/validate_target_contract.py
python3 tools/validate_traceability.py
```
