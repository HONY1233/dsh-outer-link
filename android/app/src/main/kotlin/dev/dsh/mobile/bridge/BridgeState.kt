package dev.dsh.mobile.bridge

import dev.dsh.mobile.core.model.ChatItem
import dev.dsh.mobile.core.model.ChatMessage
import dev.dsh.mobile.core.model.ContextNode
import dev.dsh.mobile.core.model.FileAttachmentRef
import dev.dsh.mobile.core.model.ImageAttachmentRef
import dev.dsh.mobile.core.model.PendingApproval
import dev.dsh.mobile.core.model.PendingInteraction
import dev.dsh.mobile.core.model.PendingQuestion
import dev.dsh.mobile.core.model.PluginContentResponse
import dev.dsh.mobile.core.model.PluginDeliverableFile
import dev.dsh.mobile.core.model.PluginSection
import dev.dsh.mobile.core.model.ToolNode
import dev.dsh.mobile.data.AppState
import dev.dsh.mobile.data.ConversationState

/**
 * Converts app state into StandardMessageCodec values for Flutter.
 *
 * This is the only place that decides what crosses the bridge. Credentials are
 * deliberately reduced to display fields: `credential` and `deviceKey` never
 * enter a channel argument, an event, or a log line.
 */
object BridgeState {
    fun app(state: AppState, revision: Long): Map<String, Any?> = linkedMapOf(
        "revision" to revision,
        "credentials" to state.credentials?.let { credentials ->
            linkedMapOf(
                "baseUrl" to credentials.baseUrl,
                "instanceId" to credentials.instanceId,
                "instanceName" to credentials.instanceName,
                "alias" to credentials.alias,
                "deviceId" to credentials.deviceId,
                "clockOffsetMs" to credentials.clockOffsetMs,
                "autoTransport" to credentials.autoTransport,
                "tunnelEnabled" to credentials.tunnelEnabled,
                "tailnetEnabled" to credentials.tailnetEnabled,
            )
        },
        "pairing" to state.pairing,
        "pairError" to state.pairError,
        "hosts" to state.hosts.map { host ->
            linkedMapOf(
                "deviceId" to host.deviceId,
                "label" to host.label,
                "baseUrl" to host.baseUrl,
                "instanceId" to host.instanceId,
                "current" to host.current,
                "lastUsedAt" to host.lastUsedAt,
            )
        },
        "addingHost" to state.addingHost,
        "webUi" to linkedMapOf("url" to state.webUiUrl),
        "sessions" to state.sessions.map(::sessionRow),
        "archivedSessions" to state.archivedSessions.map(::sessionRow),
        "sessionsLoading" to state.sessionsLoading,
        "sessionsError" to state.sessionsError,
        "myScope" to state.myScope,
        "creatingSession" to state.creatingSession,
        "createSessionError" to state.createSessionError,
        "agentPresets" to state.agentPresets.map { preset ->
            linkedMapOf(
                "id" to preset.id,
                "name" to preset.name,
                "description" to preset.description,
                "isDefault" to preset.isDefault,
                "available" to preset.available,
            )
        },
        "agentPresetsLoading" to state.agentPresetsLoading,
        "agentPresetsError" to state.agentPresetsError,
        "agentPresetsUnavailable" to state.agentPresetsUnavailable,
        "selectingAgentPreset" to state.selectingAgentPreset,
        "connection" to state.connection.let { c ->
            linkedMapOf(
                "mode" to c.mode,
                "label" to c.label,
                "signal" to c.signal,
                "latencyMs" to c.latencyMs,
                "connected" to c.connected,
                "phase" to c.phase,
                "generation" to c.generation,
                "peerState" to c.peerState,
                "cursorState" to c.cursorState,
                "channel" to c.channel,
                "lastProbeAtMs" to c.lastProbeAtMs,
                "reason" to c.reason,
                "linkState" to c.linkState,
                "streamState" to c.streamState,
                "pendingApprovals" to c.pendingApprovals,
                "pendingReplayed" to c.pendingReplayed,
                "rehandshakeCount" to c.rehandshakeCount,
                "retryTierMs" to c.retryTierMs,
                "contract" to c.contract,
            )
        },
        "connectionLine" to state.connectionLine.let { line ->
            linkedMapOf(
                "sentence" to line.sentence,
                "word" to line.word,
                "action" to line.action,
                "signal" to line.signal,
                "stale" to line.stale,
            )
        },
        "features" to state.features,
        "p2pSupported" to state.p2pSupported,
        "connectionProbing" to state.connectionProbing,
        "pluginRevision" to state.pluginRevision,
        "devices" to state.devices.map { device ->
            linkedMapOf(
                "deviceId" to device.deviceId,
                "name" to device.name,
                "platform" to device.platform,
                "model" to device.model,
                "scope" to device.scope,
                "pairedAt" to device.pairedAt,
                "lastSeenAt" to device.lastSeenAt,
                "current" to device.current,
            )
        },
        "devicesLoading" to state.devicesLoading,
        "devicesError" to state.devicesError,
        "transports" to state.transports.map { row ->
            linkedMapOf(
                "url" to row.url,
                "current" to row.current,
                "reachable" to row.reachable,
                "latencyMs" to row.latencyMs,
                "error" to row.error,
                "name" to row.name,
                "transport" to row.transport,
                "source" to row.source,
                "readOnly" to row.readOnly,
            )
        },
        "transportProbing" to state.transportProbing,
        "transportError" to state.transportError,
        "p2p" to linkedMapOf(
            "probing" to state.p2p.probing,
            "connected" to state.p2p.connected,
            "latencyMs" to state.p2p.latencyMs,
            "channel" to state.p2p.channel,
            "url" to state.p2p.url,
            "error" to state.p2p.error,
        ),
        "p2pLine" to linkedMapOf(
            "starting" to state.p2pLine.starting,
            "active" to state.p2pLine.active,
            "localUrl" to state.p2pLine.localUrl,
            "error" to state.p2pLine.error,
        ),
        "p2pTunnel" to linkedMapOf(
            "probing" to state.p2pTunnel.probing,
            "target" to state.p2pTunnel.target,
            "healthMs" to state.p2pTunnel.healthMs,
            "sessions" to state.p2pTunnel.sessions,
            "sseFrames" to state.p2pTunnel.sseFrames,
            "error" to state.p2pTunnel.error,
        ),
        "tailnet" to linkedMapOf(
            "state" to state.tailnet.state,
            "loginUrl" to state.tailnet.loginUrl,
            "ip" to state.tailnet.ip,
            "hostname" to state.tailnet.hostname,
            "error" to state.tailnet.error,
            "running" to state.tailnet.running,
            "waitingForLogin" to state.tailnet.waitingForLogin,
        ),
        "git" to linkedMapOf(
            "workspaceId" to state.git.workspaceId,
            "summary" to state.git.summary?.let { summary ->
                linkedMapOf(
                    "ok" to summary.ok,
                    "isRepo" to summary.isRepo,
                    "root" to summary.root,
                    "name" to summary.name,
                    "branch" to summary.branch,
                    "detached" to summary.detached,
                    "head" to summary.head,
                    "upstream" to summary.upstream,
                    "ahead" to summary.ahead,
                    "behind" to summary.behind,
                    "counts" to linkedMapOf(
                        "staged" to summary.counts.staged,
                        "unstaged" to summary.counts.unstaged,
                        "untracked" to summary.counts.untracked,
                        "conflicted" to summary.counts.conflicted,
                        "total" to summary.counts.total,
                    ),
                    "truncated" to summary.truncated,
                )
            },
            "log" to state.git.log?.let { log ->
                linkedMapOf(
                    "ok" to log.ok,
                    "isRepo" to log.isRepo,
                    "items" to log.items.map { commit ->
                        linkedMapOf(
                            "hash" to commit.hash,
                            "shortHash" to commit.shortHash,
                            "author" to commit.author,
                            "time" to commit.time,
                            "subject" to commit.subject,
                        )
                    },
                    "truncated" to log.truncated,
                )
            },
            "loading" to state.git.loading,
            "error" to state.git.error,
            "diff" to state.git.diff?.let { diff ->
                linkedMapOf(
                    "ok" to diff.ok,
                    "isRepo" to diff.isRepo,
                    "path" to diff.path,
                    "staged" to diff.staged,
                    "text" to diff.text,
                    "bytes" to diff.bytes,
                    "truncated" to diff.truncated,
                )
            },
            "diffPath" to state.git.diffPath,
            "diffStaged" to state.git.diffStaged,
            "diffLoading" to state.git.diffLoading,
            "diffError" to state.git.diffError,
        ),
        "conversation" to state.session?.let(::conversation),
        "search" to linkedMapOf(
            "query" to state.search.query,
            "items" to state.search.items.map { item ->
                linkedMapOf(
                    "sessionId" to item.sessionId,
                    "snippet" to item.snippet,
                )
            },
            "loading" to state.search.loading,
            "error" to state.search.error,
            "hasMore" to state.search.hasMore,
        ),
        "renamingSession" to state.renamingSession,
        "renameError" to state.renameError,
        "workspaces" to state.workspaces.map { workspace ->
            linkedMapOf(
                "workspaceId" to workspace.workspaceId,
                "title" to workspace.title,
                "path" to workspace.path,
                "sessionIds" to workspace.sessionIds,
            )
        },
        "workspacesLoading" to state.workspacesLoading,
        "workspacesError" to state.workspacesError,
        "plugins" to state.plugins.map(::plugin),
        "pluginGroups" to state.pluginGroups.map { group ->
            linkedMapOf(
                "id" to group.id,
                "title" to group.title,
                "description" to group.description,
                "kind" to group.kind,
                "defaultExpanded" to group.defaultExpanded,
                "bundle" to group.bundle?.let { bundle ->
                    linkedMapOf(
                        "enabled" to bundle.enabled,
                        "toggleable" to bundle.toggleable,
                        "protected" to bundle.protected,
                    )
                },
                "items" to group.items.map(::plugin),
            )
        },
        "pluginsLoading" to state.pluginsLoading,
        "pluginsError" to state.pluginsError,
        "pluginsUnavailable" to state.pluginsUnavailable,
        "pluginTogglingId" to state.pluginTogglingId,
        "browser" to linkedMapOf(
            "workspaceId" to state.browser.workspaceId,
            "title" to state.browser.title,
            "path" to state.browser.path,
            "entries" to state.browser.entries.map { entry ->
                linkedMapOf(
                    "name" to entry.name,
                    "type" to entry.type,
                    "size" to entry.size,
                    "modifiedAt" to entry.modifiedAt,
                )
            },
            "loading" to state.browser.loading,
            "error" to state.browser.error,
            "truncated" to state.browser.truncated,
            "file" to state.browser.file?.let { file ->
                linkedMapOf(
                    "path" to file.path,
                    "text" to file.text,
                    "loading" to file.loading,
                    "error" to file.error,
                    "eof" to file.eof,
                    "offset" to file.offset,
                    "bytes" to file.bytes,
                )
            },
        ),
    )

    private fun plugin(plugin: dev.dsh.mobile.core.model.PluginInfo): Map<String, Any?> = linkedMapOf(
        "id" to plugin.id,
        "title" to plugin.title,
        "description" to plugin.description,
        "icon" to plugin.icon,
        "enabled" to plugin.enabled,
        "phase" to plugin.phase,
        "readOnly" to plugin.readOnly,
        "protected" to plugin.protected,
    )

    private fun sessionRow(row: dev.dsh.mobile.core.model.SessionRow): Map<String, Any?> = linkedMapOf(
        "sessionId" to row.sessionId,
        "title" to row.title,
        "running" to row.running,
        "blank" to row.blank,
        "updatedAt" to row.updatedAt,
        "pinned" to row.pinned,
        "archived" to row.archived,
        "cwd" to row.cwd,
        "origin" to row.origin,
        "agentPreset" to row.agentPreset,
        "lastSeq" to row.lastSeq,
    )

    private fun conversation(state: ConversationState): Map<String, Any?> = linkedMapOf(
        "sessionId" to state.sessionId,
        "title" to state.title,
        "items" to state.items.map(::item),
        "outgoing" to state.outgoing.map(::message),
        "draftText" to state.draftText,
        "draftReasoning" to state.draftReasoning,
        "running" to state.running,
        "connected" to state.connected,
        "repairing" to state.repairing,
        "repairFromSeq" to state.repairFromSeq,
        "repairTargetSeq" to state.repairTargetSeq,
        "pending" to state.pending.map(::pending),
        "lastSeq" to state.lastSeq,
        "oldestSeq" to state.oldestSeq,
        "hasMore" to state.hasMore,
        "loading" to state.loading,
        "loadingOlder" to state.loadingOlder,
        "error" to state.error,
        "models" to state.models.map { group ->
            linkedMapOf(
                "id" to group.id,
                "name" to group.name,
                "models" to group.models.map { model ->
                    linkedMapOf(
                        "id" to model.id,
                        "name" to model.name,
                        "description" to model.description,
                        "reasoning" to model.reasoning?.let { reasoning ->
                            linkedMapOf(
                                "defaultEffort" to reasoning.defaultEffort,
                                "efforts" to reasoning.efforts.map { effort ->
                                    linkedMapOf(
                                        "id" to effort.id,
                                        "name" to effort.name,
                                        "description" to effort.description,
                                    )
                                },
                            )
                        },
                    )
                },
            )
        },
        "modelCurrent" to state.modelCurrent?.let { selection ->
            linkedMapOf(
                "provider" to selection.provider,
                "model" to selection.model,
                "reasoningEffort" to selection.reasoningEffort,
            )
        },
        "modelsLoading" to state.modelsLoading,
        "modelsError" to state.modelsError,
        "selectingModel" to state.selectingModel,
        "draftImages" to state.draftImages.map { image ->
            linkedMapOf(
                "mediaType" to image.mediaType,
                "data" to image.data,
                "name" to image.name,
            )
        },
        "draftFiles" to state.draftFiles.map { file ->
            linkedMapOf(
                "receiptId" to file.receiptId,
                "name" to file.name,
                "bytes" to file.bytes,
            )
        },
        "uploading" to state.uploading,
        "uploadError" to state.uploadError,
        "agentPreset" to state.agentPreset,
        "blank" to state.blank,
        "selectingMode" to state.selectingMode,
        "modeError" to state.modeError,
        "stats" to state.stats?.let { stats ->
            linkedMapOf(
                "sessionId" to stats.sessionId,
                "stats" to stats.stats?.let { value ->
                    linkedMapOf(
                        "turns" to value.turns,
                        "steps" to value.steps,
                        "llmMs" to value.llmMs,
                        "toolMs" to value.toolMs,
                        "ttftMs" to value.ttftMs,
                        "ttftSteps" to value.ttftSteps,
                        "decodeMs" to value.decodeMs,
                        "decodeTokens" to value.decodeTokens,
                    )
                },
                "tokens" to stats.tokens?.let { value ->
                    linkedMapOf(
                        "uncachedInputTokens" to value.uncachedInputTokens,
                        "outputTokens" to value.outputTokens,
                        "cacheReadTokens" to value.cacheReadTokens,
                        "cacheWriteTokens" to value.cacheWriteTokens,
                        "totalTokens" to value.totalTokens,
                    )
                },
                "pressure" to stats.pressure?.let { value ->
                    linkedMapOf(
                        "pressureTokens" to value.pressureTokens,
                        "projectedTokens" to value.projectedTokens,
                        "contextWindow" to value.contextWindow,
                    )
                },
            )
        },
        "statsLoading" to state.statsLoading,
        "statsError" to state.statsError,
        "pluginContent" to state.pluginContent?.let(::pluginContent),
        "pluginContentLoading" to state.pluginContentLoading,
        "pluginContentError" to state.pluginContentError,
        "jobOutputs" to state.jobOutputs.mapValues { (_, output) ->
            linkedMapOf(
                "text" to output.text,
                "next" to output.next,
                "lossy" to output.lossy,
                "status" to output.status,
                "loading" to output.loading,
                "error" to output.error,
            )
        },
        "deliverablePreview" to state.deliverablePreview?.let(::deliverableFile),
        "deliverableLoading" to state.deliverableLoading,
        "deliverableError" to state.deliverableError,
        "parentSessionId" to state.parentSessionId,
        "subagentMode" to state.subagentMode,
        "terminal" to linkedMapOf(
            "terminalId" to state.terminal.terminalId,
            "shell" to state.terminal.shell,
            "cwd" to state.terminal.cwd,
            "open" to state.terminal.open,
            "starting" to state.terminal.starting,
            "running" to state.terminal.running,
            "exitCode" to state.terminal.exitCode,
            "truncated" to state.terminal.truncated,
            "hasMore" to state.terminal.hasMore,
            "error" to state.terminal.error,
        ),
    )

    private fun <T> section(section: PluginSection<T>, row: (T) -> Map<String, Any?>): Map<String, Any?> = linkedMapOf(
        "count" to section.count,
        "items" to section.items.map(row),
        "error" to section.error,
        "retryable" to section.retryable,
    )

    private fun pluginContent(content: PluginContentResponse): Map<String, Any?> = linkedMapOf(
        "sessionId" to content.sessionId,
        "asOfSeq" to content.asOfSeq,
        "truncated" to content.truncated,
        "sections" to linkedMapOf(
            "deliverables" to section(content.sections.deliverables) { row ->
                linkedMapOf(
                    "path" to row.path,
                    "description" to row.description,
                    "turn" to row.turn,
                    "seq" to row.seq,
                    "index" to row.index,
                )
            },
            "subagents" to section(content.sections.subagents) { row ->
                linkedMapOf(
                    "id" to row.id,
                    "name" to row.name,
                    "label" to row.label,
                    "mode" to row.mode,
                    "status" to row.status,
                    "title" to row.title,
                    "tokens" to row.tokens,
                    "durationMs" to row.durationMs,
                )
            },
            "tasks" to section(content.sections.tasks) { row ->
                linkedMapOf(
                    "id" to row.id,
                    "subject" to row.subject,
                    "description" to row.description,
                    "status" to row.status,
                    "ownerName" to row.ownerName,
                    "ownerId" to row.ownerId,
                    "blockedBy" to row.blockedBy,
                )
            },
            "jobs" to section(content.sections.jobs) { row ->
                linkedMapOf(
                    "id" to row.id,
                    "kind" to row.kind,
                    "label" to row.label,
                    "status" to row.status,
                    "progress" to row.progress,
                    "detail" to row.detail,
                    "exitCode" to row.exitCode,
                    "startedAt" to row.startedAt,
                    "finishedAt" to row.finishedAt,
                    "output" to linkedMapOf(
                        "total" to row.output.total,
                        "earliest" to row.output.earliest,
                    ),
                )
            },
            "others" to section(content.sections.others) { row ->
                linkedMapOf(
                    "id" to row.id,
                    "plugin" to row.plugin,
                    "kind" to row.kind,
                    "title" to row.title,
                    "summary" to row.summary,
                    "json" to row.json?.toString(),
                    "seq" to row.seq,
                )
            },
        ),
    )

    private fun deliverableFile(file: PluginDeliverableFile): Map<String, Any?> = linkedMapOf(
        "ok" to file.ok,
        "kind" to file.kind,
        "path" to file.path,
        "name" to file.name,
        "mediaType" to file.mediaType,
        "bytes" to file.bytes,
        "text" to file.text,
        "base64" to file.base64,
        "tooLarge" to file.tooLarge,
    )

    private fun item(item: ChatItem): Map<String, Any?> = when (item) {
        is ChatMessage -> message(item)
        is ToolNode -> linkedMapOf(
            "kind" to "tool",
            "callId" to item.callId,
            "name" to item.name,
            "title" to item.title,
            "status" to item.status,
            "argumentsJson" to item.arguments?.toString(),
            "summary" to item.summary,
            "output" to item.output,
            "meta" to item.meta?.let { meta ->
                linkedMapOf(
                    "kind" to meta.kind,
                    "truncated" to meta.truncated,
                    "exitCode" to meta.exitCode,
                    "path" to meta.path,
                    "additions" to meta.additions,
                    "deletions" to meta.deletions,
                )
            },
            "turn" to item.turn,
            "step" to item.step,
            "seq" to item.seq,
            "time" to item.time,
            "endedSeq" to item.endedSeq,
            "endedTime" to item.endedTime,
        )
        is ContextNode -> linkedMapOf(
            "kind" to "context",
            "id" to item.id,
            "sourceKind" to item.sourceKind,
            "form" to item.form,
            "text" to item.text,
            "truncated" to item.truncated,
            "seq" to item.seq,
            "time" to item.time,
        )
    }

    private fun message(message: ChatMessage): Map<String, Any?> = linkedMapOf(
        "kind" to "message",
        "id" to message.id,
        "role" to message.role,
        "text" to message.text,
        "reasoning" to message.reasoning,
        "seq" to message.seq,
        "time" to message.time,
        "turn" to message.turn,
        "step" to message.step,
        "clientMessageId" to message.clientMessageId,
        "attachments" to message.attachments.map { attachment ->
            when (attachment) {
                is ImageAttachmentRef -> linkedMapOf(
                    "type" to "image",
                    "attachmentId" to attachment.attachmentId,
                    "mediaType" to attachment.mediaType,
                    "bytes" to attachment.bytes,
                    "width" to attachment.width,
                    "height" to attachment.height,
                    "name" to attachment.name,
                )
                is FileAttachmentRef -> linkedMapOf(
                    "type" to "file",
                    "attachmentId" to attachment.attachmentId,
                    "name" to attachment.name,
                    "bytes" to attachment.bytes,
                )
            }
        },
    )

    private fun pending(pending: PendingInteraction): Map<String, Any?> = when (pending) {
        is PendingApproval -> linkedMapOf(
            "kind" to "approval",
            "rpcId" to pending.rpcId,
            "sessionId" to pending.sessionId,
            "approvalId" to pending.approvalId,
            "toolName" to pending.toolName,
            "reason" to pending.reason,
            "callId" to pending.callId,
        )
        is PendingQuestion -> linkedMapOf(
            "kind" to "question",
            "rpcId" to pending.rpcId,
            "sessionId" to pending.sessionId,
            "questions" to pending.questions.map { prompt ->
                linkedMapOf(
                    "id" to prompt.id,
                    "question" to prompt.question,
                    "header" to prompt.header,
                    "detail" to prompt.detail,
                    "options" to prompt.options?.map { option ->
                        linkedMapOf("label" to option.label, "description" to option.description)
                    },
                    "multiSelect" to prompt.multiSelect,
                    "intentKind" to prompt.intentKind,
                    "approveLabel" to prompt.approveLabel,
                )
            },
        )
    }
}
