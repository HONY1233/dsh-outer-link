package dev.dsh.mobile.core.net

import dev.dsh.mobile.core.model.ChatMessage
import dev.dsh.mobile.core.model.FileAttachmentRef
import dev.dsh.mobile.core.model.ImageAttachmentRef
import dev.dsh.mobile.core.model.PromptContent
import dev.dsh.mobile.core.model.PromptRequest
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** Wire shapes shared with the host prompt and message projections. */
class AttachmentContractTest {
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        encodeDefaults = true
    }

    @Test
    fun promptPartsKeepTheContractDiscriminator() {
        val payload = json.encodeToString(
            PromptRequest.serializer(),
            PromptRequest(
                content = listOf(
                    PromptContent.Text("look"),
                    PromptContent.Image("image/png", "cG5n", "a.png"),
                    PromptContent.File("r-1"),
                ),
                clientMessageId = "m-1",
            ),
        )
        val parts = json.parseToJsonElement(payload).jsonObject["content"]!!.jsonArray
        assertEquals("text", parts[0].jsonObject["type"]!!.jsonPrimitive.content)
        assertEquals("look", parts[0].jsonObject["text"]!!.jsonPrimitive.content)
        assertEquals("image", parts[1].jsonObject["type"]!!.jsonPrimitive.content)
        assertEquals("image/png", parts[1].jsonObject["mediaType"]!!.jsonPrimitive.content)
        assertEquals("a.png", parts[1].jsonObject["name"]!!.jsonPrimitive.content)
        assertEquals("file", parts[2].jsonObject["type"]!!.jsonPrimitive.content)
        assertEquals("r-1", parts[2].jsonObject["receiptId"]!!.jsonPrimitive.content)
    }

    @Test
    fun chatMessagesDecodeImageAndFileAttachments() {
        val message = json.decodeFromString(
            ChatMessage.serializer(),
            """
            {"kind":"message","id":"m1","role":"user","text":"","seq":3,"time":4,
             "attachments":[
               {"type":"image","attachmentId":"a-1","mediaType":"image/webp","bytes":9,"width":2,"height":3},
               {"type":"file","attachmentId":"f-1","name":"notes.txt","bytes":12}
             ]}
            """.trimIndent(),
        )
        assertEquals(2, message.attachments.size)
        val image = message.attachments[0] as ImageAttachmentRef
        assertEquals("a-1", image.attachmentId)
        assertEquals(3, image.height)
        val file = message.attachments[1] as FileAttachmentRef
        assertEquals("notes.txt", file.name)
    }
}
