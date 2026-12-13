package dev.dsh.mobile

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Lock-screen "允许一次" / "拒绝" buttons.
 *
 * The intents are explicit and the receiver is not exported, so only this app
 * can answer an approval. The answer goes through the same repository call the
 * conversation UI uses; the stored device credential stays in the Keystore.
 */
class ApprovalActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_ANSWER) return
        val rpcId = intent.getStringExtra(EXTRA_RPC_ID).orEmpty()
        val outcome = intent.getStringExtra(EXTRA_OUTCOME).orEmpty()
        val sessionId = intent.getStringExtra(EXTRA_SESSION_ID).orEmpty()
        if (rpcId.isBlank() || outcome !in OUTCOMES) return
        val app = context.applicationContext as? DshApp ?: return
        app.container.repository.answerApproval(rpcId, outcome, sessionId)
        if (sessionId.isNotBlank()) InteractionAlerts.dismiss(context, sessionId)
    }

    companion object {
        const val ACTION_ANSWER = "dev.dsh.mobile.ANSWER_APPROVAL"
        const val EXTRA_RPC_ID = "rpcId"
        const val EXTRA_OUTCOME = "outcome"
        const val EXTRA_SESSION_ID = "sessionId"

        /** Outcomes the host accepts for a tool approval. */
        private val OUTCOMES = setOf("allowed-once", "rejected")

        fun pendingIntent(
            context: Context,
            rpcId: String,
            outcome: String,
            sessionId: String,
        ): PendingIntent {
            val intent = Intent(context, ApprovalActionReceiver::class.java)
                .setAction(ACTION_ANSWER)
                .putExtra(EXTRA_RPC_ID, rpcId)
                .putExtra(EXTRA_OUTCOME, outcome)
                .putExtra(EXTRA_SESSION_ID, sessionId)
            return PendingIntent.getBroadcast(
                context,
                rpcId.hashCode() * 31 + outcome.hashCode(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
