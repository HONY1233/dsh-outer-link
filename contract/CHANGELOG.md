# Contract Changelog

The v1 wire contract is versioned by `x-contract-date` in `openapi.yaml` and by
`PROTOCOL.md`; additive fields and new capability bits do not bump the `/v1`
path. Every contract change must be recorded here (see `PROTOCOL.md` §6).

## 2026-12-12

- v1 contract baseline (`openapi.yaml`, `PROTOCOL.md`, `events.schema.json`).
- Added capability-gated fields and endpoints through the 0.5.0 line:
  `pluginGroups`, `connectionSummary`, `sessionRepair`, `rehandshake`, `p2p`;
  optional `groups`/`revision` on plugins, `generation` on baseline, `stable`
  on runtime lines, and `webUi` in capabilities.

## 2026-12-16 (0.5.5)

- No wire schema or capability changes.
- Added the P-03 compatibility mechanism: `deprecations.json`,
  `compat_matrix.json`, and old-host compatibility fixtures under
  `fixtures/compat/`; `validate.py` now enforces the deprecation retention
  window, feature-bit fallback matrix, and fixture compatibility.

## 2026-12-17 (0.5.4)

- Added `GET /stream?sessionIds=...&after=...` single-connection multiplexed SSE
  endpoint (1–16 unique sessions, connection-wide `seq`, per-session
  `sessionId`/`sessionSeq`, aggregated `pendingInteractions` and cross-session
  `pendingApprovals`, stale-cursor semantics and device-revocation abort).
- Added `MultiplexBaseline` to `events.schema.json` and a multiplex baseline
  fixture in `fixtures/stream-p0.jsonl`.
- Documented slash command and file/session reference discovery endpoints in
  `contract/v1/PROTOCOL.md`; `/sessions/{id}/upload` accepts completed transfer
  `fileId` references.
- Mounted `/api/mobile/v1/privileged/*` in the unified v1 routes: read-only
  `llm.listProviders`, `agentPreset.read`, and `settings.read` adapt to pinned
  Host gateway wire shapes; `capabilities.privilegedStates` and
  `surfaceStates.privilegedSurfaces` now derive from available methods, with
  explicit deployment diagnostics still overriding.
- Wired protected `settings.set` to the confirmed Host `settings/mutate` wire
  (`{ns, ops, expectedRevision?}`) with strict payload validation; the existing
  admin + six-step + confirmation + requestId + audit gate is unchanged.
  Unconfirmed interactive/credentials methods remain `absent`.

- Added read-only schedule routes (`/api/mobile/v1/schedule/catalog|list|view|history`)
  backed by `ctx.get('schedule')` for the P1 runtime panel. They return 503
  `schedule-unavailable` when the Host does not compose the service and only
  normalize catalog/view/history fields; no mutation endpoint is added.
- Added admin schedule management routes (`/api/mobile/v1/schedule/create|update|pause|resume|run|delete`)
  with the pinned Host `remoteCreate`/`remoteEdit`/`create`/`edit`/`run`/`delete`
  shapes, whitelisted timing/target/patch normalization and `expectedUpdatedAt`
  CAS passthrough. The activation window classifies schedule writes as admin.
- Android/Flutter now expose the automation panel (global catalog, per-task
  delivery history, and admin create/edit/pause/resume/run/delete actions)
  instead of a "not supported" placeholder.
- Added message/session feedback routes: viewer `GET /feedback/messages`
  (`messageFeedback.list`), admin `POST /feedback/messages/put|delete` with
  observed `ifVersion` compare-and-set, and admin `POST /feedback/session`
  (`sessionFeedback.record`, fixed seven-category vocabulary). Feedback stays
  out of model history; missing Host services return 503 `feedback-unavailable`.
- Android/Flutter now include the feedback sheet: session feedback entry,
  message-feedback list, per-message rating/note editor with CAS version and
  remove action, plus a compact feedback action under assistant bubbles. Only
  admin devices can mutate; viewer devices remain read-only.
- Added runtime-panel endpoints: viewer `GET /skills?sessionId=…` normalizes the
  Host skill catalog (`apiProxy.skills.list` with `skills/list` gateway
  fallback; 503 `skills-unavailable` when absent) and admin
  `POST /session/goal` forwards CAS `goals.edit|pause|resume|complete|clear`
  (`apiProxy.goals.*` or Typert `goals` with `{agentId,ref,request}`; 409
  `goal-stale-revision`, 503 `goals-unavailable`).
- `/sessions/{id}/plugin-content` now returns `goal` (session goal projection),
  `skills` (read-only catalog) and `workflows` (derived from durable
  `tool-workflow/*` events with phase identity, member status and interrupted
  run semantics). Android/Flutter render goal cards with admin actions,
  workflow trees and the skill list; the composer `/` menu also offers matching
  host skills alongside commands.
- Added viewer `POST /lsp/query` over `ctx.lsp.query` with the closed
  four-operation schema, zero-based UTF-16 coordinates, normalized
  `locations`/`hover` results (workspace-relative `displayPath` derived from
  `resolvedWorkspaceUri`) and 503 `lsp-unavailable`/502 `lsp-malformed` errors.
  Android/Flutter expose an LSP query sheet from the right drawer with
  one-based input fields, location copy and hover display.
- Added read-only tool-cordis `GET/POST /cordis/inspect`: `GET`/`HEAD` lists
  normalized Host/Client providers and methods via `cordisInspect.list()`
  without a live Agent; `POST` requires a live Agent for the session
  (409 `cordis-agent-not-live`), forwards `inspect.query` with bounded input
  (16 KiB) and result (256 KiB), and maps missing service 503
  `cordis-unavailable`, unavailable Client page 503 `cordis-client-unavailable`,
  not-found 404, invalid input 400, timeout 504 and invalid/failed output 502.
  `surfaceStates.runtimePanels` includes `cordisInspect`; Android/Flutter expose
  a Cordis runtime sheet from the right drawer. No plugin mutation/hot-update
  endpoint is added.
- Tool results now preserve attachments from image chunks such as
  `read_image`: `ToolNode.attachments` and live `tool/result` `data.attachments`
  carry `ImageAttachmentRef`/`FileAttachmentRef` entries, and Android/Flutter
  render and load them inside the tool card via
  `/sessions/{sessionId}/attachment`.
- Added optional release-manifest `engineAssets` (`engineAar`/`rootfsBundle`/
  `companions`/`abis`) validation with safe relative paths and supported ABI
  checks; `verifyTriple` compares `engineAssets` when supplied.
- Added local-edition lifecycle primitives: durable session JSONL rooted at an
  explicit `DSH_SESSION_ROOT`, versioned `(edition, instanceId)` overwrite cache
  that never touches the session root, low-battery policy that pauses only
  chunks/probes and never stops the engine or changes `phase`, explicit
  redacted export excluding credentials/jobs, and loopback-only plus optional
  validated outbound local lines. Android mirrors the same contract in
  `LocalLifecycle.kt`.
- Android local-edition fail-closed contract and `:bg` service shell:
  `LocalEdition.kt` validates the explicit absolute environment triple
  (`DSH_HOME`/`DSH_CORDIS_CONFIG`/`DSH_SESSION_ROOT`, optional `DSH_CWD`),
  rejects `~`/`~/.dsh`, checks launch plans, closure changes requiring a new
  `releaseId`, single-active `(edition, instanceId)` arbitration and the engine
  closure manifest; `LocalHostService` runs in `:bg`, validates environment,
  `assets/local-engine/closure.json` and asset presence, and stops fail-closed
  with `local-engine-launcher-unavailable` when no real launcher is bundled.
  Engine AAR/rootfs/launcher and Android Provider remain unimplemented.
- Added the local engine startup protocol (`DSH_ENGINE_READY`/`DSH_ENGINE_ERROR`)
  and real Android engine artifacts: `android/engine` JNI launcher embedding a
  pinned Node 24 mobile lite runtime, deterministic rootfs closure hashing,
  build-time self-signed companion verification, and a `:bg` `LocalHostService`
  that captures the stdout launch token in memory, consumes `GET /` once,
  verifies the authority-bound cookie via `host.describe`, and writes a
  token-free cross-process status file. The Android Provider remains
  unimplemented and G4 remains open.
- Added explicit local-session export and redacted diagnostic package save
  bridge methods (`exportLocalSessions`, `saveDiagnosticPackage`) that open the
  system save picker only after validating an explicit absolute session root
  (rejecting `~` and `.dsh` paths) and capping diagnostics at 256 KiB; the
  About/settings UI exposes both user-triggered entries.
- Added the library-level Android Provider seam
  (`lib/mobile-v1/android-provider.js`): opaque AES-GCM `targetKey`
  coordinates shared by `fs` and `subprocess`, `processPath` /
  `processPathFromHostPath` / `fileUrl` / `safUri` / `contains`, fail-closed
  `SANDBOX_UNAVAILABLE` when the Provider is absent or a POC migration item
  expires, runner-failure rules before backend-local denial signatures,
  lifecycle probe caching (<=5000 ms), audited partial POC descriptor, and a
  default-disabled closed-enum fs-observation policy. Upstream Cordis mount and
  the Android native execution bridge remain pending because the upstream
  Definition module is not present in this baseline.
- Added transport safety policy (`lib/mobile-v1/transport-safety.js`): external
  channels require HTTPS, cleartext is limited to explicit loopback/LAN lines,
  `100.64.0.0/10` is never loopback/trusted, SPKI pins normalize to
  `sha256/<base64>`, missing/mismatched/expired certificates fail closed to
  offline with re-pair required and `trustDowngrade:false`, and `-k`/TLS
  verification downgrade switches are rejected. Added Android `TlsPinning`
  capture/pinned trust managers and tests; HTTPS pairing now captures the leaf
  SPKI into the encrypted credential vault and direct/SOCKS clients enforce
  it with `peerState=revoked` / `pin-mismatch` mapping to re-pair.
