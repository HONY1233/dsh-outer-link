package com.hony.dsh.mobile.core.net.session

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionEventsTest {

    @Test
    fun `用户消息取正文与幂等键`() {
        val event = SessionEvents.parse(
            """{"type":"user/message","seq":7,"time":1000,"data":{"id":"u1","role":"user",
               "content":[{"type":"text","text":"第一行"},{"type":"text","text":"第二行"}],
               "source":{"kind":"user","rpcId":"mobile:cm-9"}}}""",
        )
        val message = (event as SessionEvent.Message).message
        assertEquals("u1", message.id)
        assertEquals("user", message.role)
        assertEquals("第一行\n第二行", message.text)
        assertEquals("cm-9", message.clientMessageId)
        assertEquals(7L, message.seq)
    }

    @Test
    fun `assistant 消息取嵌套 message 并带轮号`() {
        val event = SessionEvents.parse(
            """{"type":"assistant/message","seq":12,"time":2000,"data":{"turn":3,"step":1,
               "message":{"id":"a1","role":"assistant","content":[{"type":"text","text":"好的"}]}}}""",
        )
        val message = (event as SessionEvent.Message).message
        assertEquals("a1", message.id)
        assertEquals("assistant", message.role)
        assertEquals("好的", message.text)
        assertEquals(3, message.turn)
    }

    @Test
    fun `文本增量只取 text-delta`() {
        val event = SessionEvents.parse(
            """{"type":"assistant/chunk","data":{"turn":3,"step":1,
               "chunk":{"index":0,"type":"text-delta","text":"正在"}}}""",
        )
        val draft = event as SessionEvent.Draft
        assertEquals(3, draft.turn)
        assertEquals(1, draft.step)
        assertEquals("正在", draft.text)

        val other = SessionEvents.parse(
            """{"type":"assistant/chunk","data":{"turn":3,"step":1,
               "chunk":{"index":0,"type":"reasoning-delta","text":"思考"}}}""",
        )
        assertTrue(other is SessionEvent.Other)
    }

    @Test
    fun `心跳与重同步与轮次状态`() {
        assertTrue(SessionEvents.parse("""{"type":"session/heartbeat","sessionId":"s1"}""") is SessionEvent.Heartbeat)
        assertTrue(SessionEvents.parse("""{"type":"session/resync-required","sessionId":"s1"}""") is SessionEvent.Resync)
        assertTrue((SessionEvents.parse("""{"type":"turn/start","data":{"turn":1}}""") as SessionEvent.Running).running)
        assertTrue(!(SessionEvents.parse("""{"type":"turn/end","data":{"turn":1}}""") as SessionEvent.Running).running)
    }

    @Test
    fun `纯工具消息不产生气泡`() {
        val event = SessionEvents.parse(
            """{"type":"assistant/message","seq":5,"time":1,"data":{"turn":1,
               "message":{"id":"a2","role":"assistant","content":[{"type":"tool-call","name":"read"}]}}}""",
        )
        assertTrue(event is SessionEvent.Other)
    }

    @Test
    fun `审批卡与提问卡按帧级字段解析`() {
        val approvalEvent = SessionEvents.parse(
            """{"type":"approval/requested","sessionId":"s1","rpcId":"m-1","approvalId":"a1",
               "toolName":"bash","fact":"删除 build 目录","factHighlight":true,
               "command":"rm -rf build","reason":"escalate sandbox"}""",
        )
        val approval = (approvalEvent as SessionEvent.ApprovalRequested).approval
        assertEquals("m-1", approval.rpcId)
        assertEquals("a1", approval.approvalId)
        assertEquals("bash", approval.toolName)
        assertEquals("rm -rf build", approval.command)
        assertTrue(approval.factHighlight)

        val questionEvent = SessionEvents.parse(
            """{"type":"question/requested","sessionId":"s1","rpcId":"m-2","questions":[
                 {"id":"q1","question":"选一个","header":"标题","multiSelect":true,
                  "options":[{"label":"甲","description":"a"},{"label":"乙"}],
                  "intent":{"kind":"plan-review","approve":"允许执行"}}]}""",
        )
        val question = (questionEvent as SessionEvent.QuestionRequested).question
        assertEquals("m-2", question.rpcId)
        val prompt = question.questions.single()
        assertEquals("q1", prompt.id)
        assertEquals(2, prompt.options.size)
        assertEquals("甲", prompt.options[0].label)
        assertTrue(prompt.multiSelect)
        assertEquals("plan-review", prompt.intentKind)
        assertEquals("允许执行", prompt.approveLabel)

        val resolved = SessionEvents.parse(
            """{"type":"approval/resolved","sessionId":"s1","approvalId":"a1","outcome":"rejected"}""",
        )
        assertEquals("a1", (resolved as SessionEvent.ApprovalResolved).approvalId)
        val questionResolved = SessionEvents.parse(
            """{"type":"question/resolved","sessionId":"s1","questionRpcId":"m-2"}""",
        )
        assertEquals("m-2", (questionResolved as SessionEvent.QuestionResolved).rpcId)
    }

    @Test
    fun `无法解析的帧安全忽略`() {
        assertTrue(SessionEvents.parse("not json") is SessionEvent.Other)
        assertTrue(SessionEvents.parse("""{"type":"unknown/frame"}""") is SessionEvent.Other)
        assertNull((SessionEvents.parse("""{"type":"user/message","seq":1,"data":{}}""") as? SessionEvent.Message))
    }
}
