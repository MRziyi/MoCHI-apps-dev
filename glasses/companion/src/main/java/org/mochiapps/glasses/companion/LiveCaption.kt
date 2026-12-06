package org.mochiapps.glasses.companion

import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

/**
 * Streams the wearer's words to the Listening card while the microphone is open.
 * It runs beside the Guide turn and never affects it: the Guide still receives the full recording.
 */
internal class LiveCaption(services: ModelServices, private val sentence: (String) -> Unit = {}, private val update: (String) -> Unit) {
    private val done = StringBuilder()
    private var partial = ""
    @Volatile private var closed = false
    /** The caption connection is open and working, so an empty transcript means no words were heard. */
    @Volatile var healthy = false; private set
    /** Server voice activity: true from speech start until its segment ends. */
    @Volatile var hearing = false; private set
    /** When the transcript or voice activity last changed. */
    @Volatile var changedAt = 0L; private set
    private fun touch() { changedAt = android.os.SystemClock.elapsedRealtime() }
    private val socket: WebSocket = EventServices.http.newWebSocket(
        Request.Builder().url("wss://api.openai.com/v1/realtime?intent=transcription")
            .header("Authorization", "Bearer " + services.secret("openai")).build(),
        object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                healthy = true
                val input = JSONObject()
                    .put("format", JSONObject().put("type", "audio/pcm").put("rate", 24000))
                    .put("noise_reduction", JSONObject().put("type", "near_field"))
                    .put("transcription", JSONObject().put("model", "gpt-4o-transcribe"))
                    .put("turn_detection", JSONObject().put("type", "server_vad").put("silence_duration_ms", 240)
                        .put("prefix_padding_ms", 200).put("threshold", 0.45))
                ws.send(JSONObject().put("type", "session.update").put("session", JSONObject()
                    .put("type", "transcription").put("audio", JSONObject().put("input", input))).toString())
            }
            override fun onMessage(ws: WebSocket, text: String) {
                val event = runCatching { JSONObject(text) }.getOrNull() ?: return
                when (event.optString("type")) {
                    "conversation.item.input_audio_transcription.delta" -> { partial += event.optString("delta"); touch(); publish() }
                    "input_audio_buffer.speech_started" -> { hearing = true; touch() }
                    "input_audio_buffer.speech_stopped" -> { hearing = false; touch() }
                    "conversation.item.input_audio_transcription.completed" -> {
                        val words = event.optString("transcript").trim()
                        if (words.isNotEmpty()) { if (done.isNotEmpty()) done.append(' '); done.append(words) }
                        partial = ""; touch(); publish()
                        if (!closed && words.isNotEmpty()) sentence(done.toString())
                    }
                    "error" -> { healthy = false; android.util.Log.i("GuideVoice", "Live caption unavailable: " + event.optJSONObject("error")?.optString("message")) }
                }
            }
            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                healthy = false
                android.util.Log.i("GuideVoice", "Live caption connection failed")
            }
        })

    private fun publish() {
        if (closed) return
        val text = (done.toString() + if (partial.isBlank()) "" else " " + partial.trim()).trim()
        if (text.isNotEmpty()) update(text.takeLast(300))
    }

    /** 16 kHz mono PCM, as recorded. */
    fun append(pcm16k: ByteArray) {
        if (closed || pcm16k.isEmpty()) return
        socket.send(JSONObject().put("type", "input_audio_buffer.append")
            .put("audio", Base64.encodeToString(upsample24k(pcm16k), Base64.NO_WRAP)).toString())
    }

    /** Everything transcribed so far; [settled] once no segment is still being transcribed. */
    val text: String get() = (done.toString() + " " + partial).trim()
    val settled: Boolean get() = partial.isBlank() && done.isNotEmpty()

    fun close() { closed = true; socket.close(1000, null) }
}

internal fun upsample24k(input: ByteArray): ByteArray {
    val count = input.size / 2
    if (count == 0) return ByteArray(0)
    val output = ByteArray((count * 3 / 2) * 2)
    fun sample(index: Int): Int {
        val i = index.coerceAtMost(count - 1) * 2
        return ((input[i].toInt() and 255) or (input[i + 1].toInt() shl 8)).toShort().toInt()
    }
    for (i in 0 until output.size / 2) {
        val start = i * 2 / 3
        val fraction = i * 2 % 3
        val value = (sample(start) * (3 - fraction) + sample(start + 1) * fraction) / 3
        output[i * 2] = value.toByte(); output[i * 2 + 1] = (value shr 8).toByte()
    }
    return output
}

private val danglingWords = setOf("and","or","but","so","because","the","a","an","to","of","for","with","about","in","on","at",
    "my","your","is","are","was","um","uh","like","if","that","which","then","what","where","who","how","can","could","would","this")

private val whWords = setOf("what","what's","whats","who","who's","which","where","where's","how","why","when")

/**
 * How a transcript reads, to pace a hands-free turn: true when it is a finished request (sentence
 * punctuation, not on a word that needs more), false when it stops mid-phrase, null when unclear.
 */
internal fun soundsComplete(text: String): Boolean? {
    val t = text.trim()
    if (t.isEmpty()) return null
    if (t.endsWith("...") || t.endsWith("…") || t.endsWith(",") || t.endsWith("，")) return false
    val last = t.trimEnd('.', '?', '!', '。', '？', '！', ' ').substringAfterLast(' ').lowercase()
    val dangling = last in danglingWords
    return when (t.last()) {
        '.', '!', '。', '！' -> !dangling
        // "What is this about?" is finished; "Can you find me a session about?" is not.
        '?', '？' -> if (!dangling) true else if (t.lowercase().substringBefore(' ') in whWords) null else false
        else -> if (dangling) false else null
    }
}

/** Short system announcements in the Guide's own voice (OpenAI marin), as 24 kHz PCM. */
internal suspend fun guideVoiceClip(services: ModelServices, text: String): ByteArray = withContext(Dispatchers.IO) {
    val body = JSONObject().put("model", "gpt-4o-mini-tts").put("voice", "marin").put("input", text)
        .put("response_format", "pcm").put("instructions", "Calm, clear, friendly assistant. Natural pace.")
    val request = Request.Builder().url("https://api.openai.com/v1/audio/speech")
        .header("Authorization", "Bearer " + services.secret("openai"))
        .post(body.toString().toRequestBody(EventServices.json)).build()
    EventServices.http.newCall(request).execute().use { response ->
        check(response.isSuccessful) { "Speech synthesis failed (HTTP ${response.code})." }
        response.body!!.bytes()
    }
}
