package org.mochiapps.glasses.companion

import android.util.Base64
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ReceiveChannel
import kotlinx.coroutines.withTimeout
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject

/** Opens a fresh OpenAI conversation for an explicitly submitted Guide voice turn. */
internal class VoiceGuide(private val services: ModelServices, private val sockets: WebSocket.Factory = EventServices.http) {
    data class Answer(val user: String, val reply: String)

    suspend fun run(
        history: JSONArray, instructions: String, tools: JSONArray, audio: ReceiveChannel<ByteArray>,
        textInput: String? = null, firstTool: String? = null,
        submitted: () -> Unit, onAudio: (ByteArray) -> Unit, onTranscript: (String) -> Unit,
        onUser: (String) -> Unit, onToolActivity: (Boolean) -> Unit = {}, shouldFinishTools: () -> Boolean = { false },
        tool: suspend (String, JSONObject) -> String?
    ): Answer {
        val incoming = Channel<JSONObject>(256)
        val turnEvents = setOf("session.created", "session.updated", "error", "response.done",
            "conversation.item.input_audio_transcription.completed", "conversation.item.input_audio_transcription.failed",
            "response.output_audio.delta", "response.output_audio_transcript.delta", "response.output_audio_transcript.done",
            "response.output_item.added", "response.function_call_arguments.delta", "response.function_call_arguments.done")
        val request = Request.Builder()
            .url("wss://api.openai.com/v1/realtime?model=gpt-realtime-2")
            .header("Authorization", "Bearer ${services.secret("openai")}")
            .build()
        val socket = sockets.newWebSocket(request, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                val message = runCatching { JSONObject(text) }.getOrNull()
                if (message == null) { webSocket.cancel(); return }
                val type=message.optString("type")
                // History insertions also emit acknowledgements, which the turn never needs to queue.
                if (type in turnEvents && !incoming.trySend(message).isSuccess) webSocket.cancel()
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                incoming.close(IllegalStateException(when (response?.code) {
                    401, 403 -> "Check OpenAI Realtime access in Model services."
                    429 -> "OpenAI Realtime quota or rate limit reached."
                    else -> "Could not connect to OpenAI Realtime."
                }))
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { incoming.close() }
        })
        fun send(type: String, fields: JSONObject = JSONObject()) {
            check(socket.send(fields.put("type", type).toString())) { "The voice connection closed." }
        }
        suspend fun next(): JSONObject = incoming.receive().also {
            check(it.optString("type") != "error") {
                if (it.optJSONObject("error")?.optString("code") == "input_audio_buffer_commit_empty") "No speech was sent. Try again."
                else "OpenAI could not complete the voice turn. Try again."
            }
        }
        suspend fun waitFor(type: String) {
            while (next().optString("type") != type) Unit
        }
        fun createItem(item: JSONObject) = send("conversation.item.create", JSONObject().put("item", item))
        val format = JSONObject().put("type", "audio/pcm").put("rate", 24000)
        val settings = JSONObject().put("type", "realtime").put("instructions", instructions)
            .put("tools", tools).put("output_modalities", JSONArray().put("audio"))
            .put("audio", JSONObject().put("input", JSONObject().put("format", format)
                .put("turn_detection", JSONObject.NULL)
                // The microphone is a few centimeters from the speaker's mouth: suppress the room around it.
                .put("noise_reduction", JSONObject().put("type", "near_field"))
                .put("transcription", JSONObject().put("model", "gpt-4o-transcribe")))
                .put("output", JSONObject().put("format", format).put("voice", "marin")))
        try {
            withTimeout(12000) {
                waitFor("session.created")
                send("session.update", JSONObject().put("session", settings))
                waitFor("session.updated")
                for (i in 0 until history.length()) {
                    val message = history.getJSONObject(i)
                    val role = message.getString("role")
                    val part = JSONObject().put("type", if (role == "assistant") "output_text" else "input_text")
                        .put("text", message.getString("content"))
                    createItem(JSONObject().put("type", "message").put("role", role)
                        .put("content", JSONArray().put(part)))
                }
            }
            if (textInput != null) {
                createItem(JSONObject().put("type","message").put("role","user").put("content",
                    JSONArray().put(JSONObject().put("type","input_text").put("text",textInput))))
            } else {
                var samples = 0
                for (data in audio) {
                    check(socket.queueSize() < 512 * 1024) { "Voice upload is too slow. Try again." }
                    val pcm = pcm24k(data)
                    samples += data.size / 2
                    send("input_audio_buffer.append", JSONObject().put("audio", Base64.encodeToString(pcm, Base64.NO_WRAP)))
                }
                check(samples >= 1600) { "Speak briefly before sending again." }
                android.util.Log.i("GuideVoice","Manual turn submitted: ${samples*1000L/16000} ms of microphone PCM")
                submitted()
                send("input_audio_buffer.commit")
            }
            val firstResponse = JSONObject()
            if (firstTool != null) firstResponse.put("response", JSONObject().put("tool_choice",
                JSONObject().put("type", "function").put("name", firstTool)))
            send("response.create", firstResponse)
            return withTimeout(60000) {
                var user: String? = if (textInput == null) null else ""
                val spoken = StringBuilder()
                val part = StringBuilder()
                var responseDone = false
                var delegated = false
                var toolCount = 0
                var finalOnly = false
                val completedCalls = mutableMapOf<String, String>()
                val readResults = mutableMapOf<List<String>, String>()
                var callingTools=false
                fun setToolActivity(active:Boolean) {
                    if(active==callingTools) return
                    callingTools=active
                    onToolActivity(active)
                }
                suspend fun process(event: JSONObject) {
                    when (event.optString("type")) {
                        "conversation.item.input_audio_transcription.completed" -> {
                            user = event.optString("transcript")
                            if (!user.isNullOrBlank()) onUser(user.orEmpty())
                        }
                        "conversation.item.input_audio_transcription.failed" -> user = ""
                        "response.output_item.added" -> if(event.optJSONObject("item")?.optString("type")=="function_call") setToolActivity(true)
                        "response.function_call_arguments.delta", "response.function_call_arguments.done" -> setToolActivity(true)
                        "response.output_audio.delta" -> if(!delegated)
                            onAudio(Base64.decode(event.getString("delta"), Base64.DEFAULT))
                        "response.output_audio_transcript.delta" -> if(!delegated) {
                            part.append(event.optString("delta"))
                            val caption=(if(spoken.isEmpty()) "" else "$spoken ") + part
                            onTranscript(caption.takeLast(1500))
                        }
                        "response.output_audio_transcript.done" -> if(!delegated) {
                            val text = event.optString("transcript").ifBlank { part.toString() }.trim()
                            if (text.isNotEmpty()) {
                                if (spoken.isNotEmpty()) spoken.append(' ')
                                spoken.append(text)
                                if (text != part.toString().trim()) onTranscript(spoken.takeLast(1500).toString())
                            }
                            part.clear()
                        }
                        "response.done" -> {
                            val response = event.getJSONObject("response")
                            check(response.optString("status") == "completed") { "The voice reply could not finish." }
                            val output = response.getJSONArray("output")
                            val calls = (0 until output.length()).map(output::getJSONObject).filter { it.optString("type") == "function_call" }
                            if (calls.isEmpty()) {
                                responseDone=true
                                setToolActivity(false)
                            } else {
                                setToolActivity(true)
                                check(!finalOnly) { "I could not finish the search or prepare a plan change." }
                                var repeated=true
                                for (call in calls) {
                                    val id=call.getString("call_id")
                                    val name=call.getString("name")
                                    val args=JSONObject(call.optString("arguments","{}"))
                                    val readKey=if (name in READ_TOOLS) listOf(name) + args.keys().asSequence().sorted()
                                        .mapNotNull { key ->
                                            val value=args.optString(key).trim().lowercase()
                                            value.takeIf(String::isNotEmpty)?.let {
                                                val normalized=if(name=="search_program" && key=="argument")
                                                    it.split("|").map { group -> programSearchWords(group).joinToString(" ") }.sorted().joinToString("|")
                                                else it
                                                "$key=$normalized"
                                            }
                                        }.toList() else null
                                    val cached=completedCalls[id] ?: readKey?.let(readResults::get)
                                    val result=when {
                                        cached!=null -> cached
                                        toolCount>=MAX_TOOL_CALLS || shouldFinishTools() && name!="update_profile" ->
                                            "No further tool was run. Report the results or pending confirmation already prepared."
                                        else -> {
                                            repeated=false
                                            toolCount++
                                            val started=android.os.SystemClock.elapsedRealtime()
                                            tool(name,args).also {
                                                android.util.Log.i("GuideVoice","Tool $name finished in ${android.os.SystemClock.elapsedRealtime()-started} ms")
                                                if(it!=null && readKey!=null) readResults[readKey]=it
                                            }
                                        }
                                    }
                                    if(result==null) {
                                        delegated=true
                                        responseDone=true
                                        setToolActivity(false)
                                        return
                                    }
                                    completedCalls[id]=result
                                    createItem(JSONObject().put("type","function_call_output").put("call_id",id).put("output",result))
                                }
                                finalOnly=repeated || shouldFinishTools() || toolCount>=MAX_TOOL_CALLS
                                setToolActivity(false)
                                if(finalOnly) {
                                    val finish=JSONObject().put("tool_choice","none").put("instructions",instructions+
                                        "\nFinish using the results you already have. Report the pending confirmation verbatim when applicable. " +
                                        "If the search was incomplete, say what you found and what is missing. Never say a plan change was made unless a tool confirmed it.")
                                    send("response.create",JSONObject().put("response",finish))
                                } else send("response.create")
                            }
                        }
                    }
                }
                while (!responseDone) process(next())
                // The final user transcript can arrive shortly after response.done.
                if (user == null) withTimeoutOrNull(2000) { while (user == null) process(next()) }
                Answer(user.orEmpty().trim(), spoken.toString().trim())
            }
        } finally {
            socket.cancel()
            incoming.cancel()
        }
    }

    private fun pcm24k(input: ByteArray): ByteArray {
        val count = input.size / 2
        val output = ByteArray((count * 3 / 2) * 2)
        fun sample(index: Int): Int {
            val i = index.coerceAtMost(count - 1) * 2
            return ((input[i].toInt() and 255) or (input[i + 1].toInt() shl 8)).toShort().toInt()
        }
        for (i in 0 until output.size / 2) {
            val start = i * 2 / 3
            val fraction = i * 2 % 3
            val interpolated = (sample(start) * (3 - fraction) + sample(start + 1) * fraction) / 3
            output[i * 2] = interpolated.toByte()
            output[i * 2 + 1] = (interpolated shr 8).toByte()
        }
        return output
    }
}

private const val MAX_TOOL_CALLS = 7
private val READ_TOOLS = setOf("search_program","read_program_details","read_plan","read_collection")
