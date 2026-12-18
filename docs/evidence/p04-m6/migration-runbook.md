# 0.5.6 → 统一 v1 迁移与回退操作手册（M6-04）

> **范围**：宿主侧 legacy `storages/dsh-mobile-gateway/{devices.json,instance.json}`、旧插件配置到统一 v1 的迁移、备份与回退。  
> **原则**：显式 `DSH_HOME`/`--home`，不偷读 `~/.dsh`；不删除/不改动 legacy 目录以保留旧实现回退；不迁移一次性配对票据；不输出设备名、凭据、ticket 值或凭据文件路径；文件 0600/目录 0700。

## 1. 迁移前检查

```sh
node scripts/migrate-mobile-v1.mjs plan --home "$DSH_HOME"
```

只读输出摘要：`legacyPresent`、`deviceCount`、`hasInstanceId`、`hasPairingTicket`、`hasAudit`、`hasV1State`。确认 `legacyPresent=true` 且设备数符合预期后再继续。`plan` 不写任何文件。

## 2. 预演（不落盘）

```sh
node scripts/migrate-mobile-v1.mjs migrate --home "$DSH_HOME" --dry-run \
  --legacy-config /path/to/legacy-plugin-config.json
```

检查 `plan.devicesToAdd`、`identityMigrated`、`configMigrated`、`warnings`：
- `pairing-ticket-not-migrated`：系统不会迁移旧配对票据，设备需重新扫码/重配对；
- `cloudflare.tokenFile-not-copied`：凭据文件引用不会复制，需在宿主面板重新绑定；
- `legacy-features-replaced-by-unified-defaults`：旧 `features` 由统一 v1 默认清单替代。

## 3. 正式迁移（带备份）

```sh
node scripts/migrate-mobile-v1.mjs migrate --home "$DSH_HOME" --backup \
  --legacy-config /path/to/legacy-plugin-config.json
```

输出 `backupId`（`snapshot-<ms>-<hex>`）时请记录：
- 设备写入 `storages/dsh-mobile-v1/devices-<hash>.json`（按 `(remote, instanceId)` 分区），0600；
- `identity.json` 仅当目标不存在时写入；
- `mobile-v1.json` 仅当目标不存在时生成，保留 safe 字段并丢弃凭据文件引用；
- 冲突（同 `deviceId` 不同 `keyId`、跨设备复用 `keyId`、超过 16 台）会失败关闭且不改目标文件。

## 4. 查看与回退

```sh
node scripts/migrate-mobile-v1.mjs backups --home "$DSH_HOME"
node scripts/migrate-mobile-v1.mjs rollback --home "$DSH_HOME" --backup-id "$BACKUP_ID"
```

回退将快照中的 `devices.json`/`identity.json`/`mobile-v1.json` 原子恢复到 v1 目标路径；legacy 目录仍保持原样，可切回旧 host-plugin 实现验证兼容。`backupId` 必须匹配 `snapshot-<digits>-<hex>`，不接受路径穿越。

## 5. 迁移后验证与重配对

1. 检查 v1 目录/文件权限（目录 0700、文件 0600）及 `identity.json` 与 `mobile-v1.json` 的 `instanceId` 一致；
2. 旧配对票据已作废，手机端重新扫描面板/CLI 新签发的 `dshpair://` 二维码；
3. 在旧实现回退前不要删除 `storages/dsh-mobile-gateway/`；确认新宿主会话/设备正常后再按发布手册归档；
4. 若宿主认证链/证书固定失败，按 M2-04 重建配对，不通过 `-k` 或关闭 TLS 校验绕过。

## 6. 本地演练记录（2026-12-18，一次性临时目录）

环境：临时隔离 `DSH_HOME`（仓库外，演练后删除），预置 1 台 legacy 设备、1 台已有 v1 设备、1 个 legacy 配对票据、1 份含凭据文件引用的 legacy 配置。执行结果：

- `plan`：`legacyPresent=true`、`deviceCount=1`、`hasInstanceId=true`、`hasPairingTicket=true`、`hasAudit=true`、`hasV1State=true`；
- `migrate --dry-run`：`devicesToAdd=1`、`configMigrated=true`、`legacyPreserved=true`，无落盘；
- `migrate --backup`：`ok=true`，产出 `backupId`，告警含 `pairing-ticket-not-migrated`、`cloudflare.tokenFile-not-copied`、`legacy-features-replaced-by-unified-defaults`；
- `backups`：列出 1 个快照（`devices.json`、`identity.json`）；
- `rollback`：`ok=true`，`restored=["devices.json","identity.json"]`，此前 v1 设备恢复为迁移前集合；
- 权限：v1 目录 700、`identity.json` 600、备份目录 700、备份 `devices.json` 600、`mobile-v1.json` 600；
- 脱敏扫描：迁移 stdout/stderr 未出现演练设备名、占位设备密钥、占位 ticket、凭据文件路径；
- 回退后 legacy `devices.json` 仍保留原内容（旧实现回退可用）。

**未执行（不记为通过）**：0.5.6 APK → 新 APK 真机/模拟器覆盖安装与重配对全链路、旧 host-plugin 实际回退启动、真实凭据/会话归档跨版本演练；这些仍需真机矩阵与发布候选阶段补齐。
