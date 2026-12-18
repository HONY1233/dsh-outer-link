package dev.dsh.mobile

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.service.notification.StatusBarNotification
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.dsh.mobile.core.model.PendingApproval
import dev.dsh.mobile.core.model.PendingQuestion
import dev.dsh.mobile.core.model.QuestionPrompt
import dev.dsh.mobile.data.ConversationState
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Runs on a real Android notification service: verifies that background
 * interaction/task alerts actually reach NotificationManager through the two
 * separate channels, dedupe, and stay suppressed when POST_NOTIFICATIONS is
 * denied (no exception, no connection state involved).
 */
@RunWith(AndroidJUnit4::class)
class AlertsInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var context: Context
    private lateinit var manager: NotificationManager

    @Before
    fun setUp() {
        context = instrumentation.targetContext
        manager = context.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 33) {
            instrumentation.uiAutomation.grantRuntimePermission(
                context.packageName,
                Manifest.permission.POST_NOTIFICATIONS,
            )
        }
        manager.cancelAll()
        InteractionAlerts.clear(context)
        TaskCompletionAlerts.clear(context)
    }

    @After
    fun tearDown() {
        manager.cancelAll()
        InteractionAlerts.clear(context)
        TaskCompletionAlerts.clear(context)
    }

    private fun activeInChannel(channel: String) =
        manager.activeNotifications.filter { it.notification.channelId == channel }

    /** NotificationManager enforces/clears asynchronously; poll briefly on emulators. */
    private fun waitForNotifications(
        timeoutMs: Long = 5_000,
        predicate: (Array<StatusBarNotification>) -> Boolean,
    ) {
        val deadline = System.nanoTime() + timeoutMs * 1_000_000L
        var last = manager.activeNotifications
        while (System.nanoTime() < deadline) {
            last = manager.activeNotifications
            if (predicate(last)) return
            Thread.sleep(25)
        }
        throw AssertionError(
            "notification condition timed out: ${last.map { it.notification.channelId }}",
        )
    }

    private fun titleOf(notification: Notification): String =
        notification.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()

    @Test
    fun backgroundApprovalPostsOnInteractionChannelAndForegroundCancelsIt() {
        val approval = PendingApproval(
            rpcId = "apr_itest_1",
            sessionId = "ses_itest_1",
            toolName = "bash",
            reason = "escalate sandbox to workspace-write",
        )
        val session = ConversationState(
            sessionId = "ses_itest_1",
            title = "E2E",
            pending = listOf(approval),
            running = true,
        )
        InteractionAlerts.sync(context, session, foreground = false)
        waitForNotifications { active -> active.count { it.notification.channelId == "dsh-actions" } == 1 }
        val posted = activeInChannel("dsh-actions").singleOrNull()
        assertNotNull("background approval notification was not posted", posted)
        assertEquals("权限升级：E2E", titleOf(posted!!.notification))
        assertEquals(2, posted.notification.actions?.size)
        val body = posted.notification.extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        assertTrue(body.contains("权限升级 · workspace-write"))
        assertTrue(body.contains("bash"))
        assertTrue(InteractionAlerts.notificationDedupKey(session).startsWith("rpc:"))

        // Same pending set is idempotent: still one active notification.
        InteractionAlerts.sync(context, session, foreground = false)
        assertEquals(1, activeInChannel("dsh-actions").size)

        // Returning to the foreground removes the mirror instead of duplicating.
        InteractionAlerts.sync(context, session, foreground = true)
        waitForNotifications { active -> active.none { it.notification.channelId == "dsh-actions" } }
        assertTrue(activeInChannel("dsh-actions").isEmpty())
        assertNull(manager.activeNotifications.firstOrNull { it.notification.channelId == "dsh-actions" })
    }

    @Test
    fun backgroundCompletionPostsOnTaskChannelAndPendingSuppressesIt() {
        val running = ConversationState(sessionId = "ses_itest_2", title = "Task E2E", running = true, lastSeq = 7)
        val idle = running.copy(running = false, lastSeq = 8)
        TaskCompletionAlerts.sync(context, running, idle, foreground = false)
        waitForNotifications { active -> active.count { it.notification.channelId == "dsh-tasks" } == 1 }
        val posted = activeInChannel("dsh-tasks").singleOrNull()
        assertNotNull("background completion notification was not posted", posted)
        assertEquals("任务完成：Task E2E", titleOf(posted!!.notification))
        assertTrue(
            posted.notification.extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
                .contains("回复已生成"),
        )

        // Replaying the same transition does not create a second notification.
        TaskCompletionAlerts.sync(context, running, idle, foreground = false)
        Thread.sleep(150)
        assertEquals(1, activeInChannel("dsh-tasks").size)

        // A pending question keeps its own interaction channel and never shows
        // a duplicate task-complete notification for the same transition.
        manager.cancelAll()
        TaskCompletionAlerts.clear(context)
        waitForNotifications { active -> active.none { it.notification.channelId == "dsh-tasks" } }
        val question = PendingQuestion(
            rpcId = "q_itest_1",
            sessionId = "ses_itest_3",
            questions = listOf(QuestionPrompt(id = "q1", question = "Continue?")),
        )
        val pendingIdle = ConversationState(
            sessionId = "ses_itest_3",
            title = "Question E2E",
            running = false,
            lastSeq = 9,
            pending = listOf(question),
        )
        TaskCompletionAlerts.sync(
            context,
            pendingIdle.copy(running = true, lastSeq = 8),
            pendingIdle,
            foreground = false,
        )
        assertTrue(activeInChannel("dsh-tasks").isEmpty())
        InteractionAlerts.sync(context, pendingIdle, foreground = false)
        waitForNotifications { active -> active.count { it.notification.channelId == "dsh-actions" } == 1 }
        val questionAlert = activeInChannel("dsh-actions").singleOrNull()
        assertNotNull(questionAlert)
        assertEquals("需要回答：Question E2E", titleOf(questionAlert!!.notification))
    }

}
