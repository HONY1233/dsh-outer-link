package com.hony.dsh.mobile.core.model.interaction

/** 会话流里一张等待作答的审批卡（`approval/requested` 帧）。 */
data class PendingApproval(
    val rpcId: String,
    val sessionId: String,
    val approvalId: String,
    val toolName: String = "",
    val reason: String = "",
    val fact: String = "",
    val factHighlight: Boolean = false,
    val command: String = "",
)

/** 选择题的一个选项（宿主 `AskUserQuestion` 的 options 原样透传）。 */
data class QuestionOption(
    val label: String = "",
    val description: String = "",
)

data class QuestionPrompt(
    val id: String,
    val question: String,
    val header: String = "",
    val detail: String = "",
    val options: List<QuestionOption> = emptyList(),
    val multiSelect: Boolean = false,
    /** `plan-review` 表示这是计划评审卡；`approveLabel` 是批准按钮文案。 */
    val intentKind: String = "",
    val approveLabel: String = "",
)

/** 一张等待作答的提问卡（`question/requested` 帧）。 */
data class PendingQuestion(
    val rpcId: String,
    val sessionId: String,
    val questions: List<QuestionPrompt>,
)

/** 回传给 `/question/respond` 的一条答案：每题恰好一条。 */
data class QuestionAnswer(
    val id: String,
    val selected: List<String>,
    val custom: String? = null,
)
