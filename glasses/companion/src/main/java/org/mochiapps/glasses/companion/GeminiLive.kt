package org.mochiapps.glasses.companion

import android.util.Base64
import android.os.SystemClock
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import okhttp3.*
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject

internal data class VisualToolResult(val message:String,val handoff:Boolean=false)

/**
 * A realtimeInput message with one media blob. Base64 never needs JSON escaping, so the message is
 * written directly: escaping a camera frame character by character cost more than encoding it.
 */
internal fun realtimeMedia(kind: String, mimeType: String, bytes: ByteArray): String {
    val data = Base64.encodeToString(bytes, Base64.NO_WRAP)
    return StringBuilder(data.length + 80).append("{\"realtimeInput\":{\"").append(kind)
        .append("\":{\"mimeType\":\"").append(mimeType).append("\",\"data\":\"").append(data).append("\"}}}").toString()
}

/** How a visual session decides when to speak. Unprompted speech is rare, short and new. */
internal const val VISUAL_SESSION_POLICY =
    "You watch the wearer's live camera view. Silence is the right response to most moments. " +
    "Speak without being asked only when something newly appears or changes that matters for the wearer's goal or safety: " +
    "say it once, in one short sentence, as soon as you see it. " +
    "Never give status updates, never say you are still looking or that nothing has changed, never ask whether to continue, " +
    "and do not repeat what you already said. " +
    "Ignore speech that is not addressed to you, such as nearby conversations, announcements or your own voice. " +
    "When the wearer asks you something, answer briefly from the current view. "

/**
 * How the one Visual assistant serves different goals. Posters, people and a named person are goals,
 * not modes: the wearer can change them at any time with set_goal.
 */
internal const val VISUAL_GOAL_GUIDANCE =
    "For a goal about posters, briefly alert the wearer when a newly visible poster matches their interests, once per poster. " +
    "For a goal about meeting people, say when someone approaches or becomes available to talk: where they are, what they are doing, " +
    "and their readable badge name and affiliation; ignore isolated badges and minor movements. " +
    "When a badge detector watches for a named person, never announce or guess that person yourself: the detector reports their badge, then you tell the wearer. " +
    "Whenever the wearer says what you should watch for or help with, or changes it, first call set_goal with their goal, and watch_for for a named person they want to find; then reply briefly and follow the new goal from then on. " +
    "Answer conference program questions yourself with find_author_sessions, search_program, read_program_details and read_plan, then keep watching. " +
    "To change the wearer's plan, use ask_conference_guide. For a detailed reading of a poster, slide, badge or scene, use inspect_current_view. " +
    "When the wearer asks to stop, end or go back, call return_to_guide. "

/** Program lookups the Visual assistant answers by itself, without leaving the live session. */
internal val LIVE_PROGRAM_TOOLS = listOf("find_author_sessions","search_program","read_program_details","read_plan")

/** Debuggable builds only: log live transcripts for timing tests. */
@Volatile internal var logLiveTranscripts=false

/** One camera and optional microphone share a Live session for an explicit visual task. */
internal class GeminiLive(private val services: ModelServices, private val sockets: WebSocket.Factory = EventServices.http) {
    // UI and session callbacks run on the same dispatcher.
    private var question: String? = null
    @Volatile private var questionFromWearer = true
    private var revision = 0L

    private var microphone: ((ByteArray) -> Unit)? = null
    fun sendAudio(pcm: ByteArray) { microphone?.invoke(pcm) }
    private var setActivity: ((Boolean) -> Unit)? = null
    fun speechActivity(started: Boolean) { setActivity?.invoke(started) }
    private var cancelActivity: (() -> Unit)? = null
    private var localSpeechStart: (() -> Unit)? = null
    /**
     * The glasses heard the wearer start speaking and already stopped the reply. Treat it as the
     * start of their turn now, so no more reply audio plays, without waiting for the provider.
     */
    fun wearerStarted() { localSpeechStart?.invoke() }
    fun cancelSpeechActivity() { cancelActivity?.invoke() }

    fun interrupt() { revision++; question = null }
    /**
     * Sends a turn. [fromWearer] is false for the app's own prompts, such as the greeting or a badge
     * found: the model only speaks then, and cannot call tools as if the wearer had asked.
     */
    fun ask(text: String, fromWearer: Boolean = true) { questionFromWearer = fromWearer; revision++; question = text }

    suspend fun run(task: String, frame: suspend () -> ByteArray?, ready: suspend () -> Unit,
                    canRespond: () -> Boolean, answer: suspend (String) -> Unit,
                    nativeAudio: Boolean = false, manualVoice: Boolean = false,
                    audio: (ByteArray) -> Unit = {}, interrupted: () -> Unit = {},
                    userSpeech: (String) -> Unit = {}, voiceStarted: () -> Unit = {}, voiceEnded: () -> Unit = {},
                    prepareCamera:(suspend ()->Unit)?=null, visualTool:(suspend (String,JSONObject,String,ByteArray?)->VisualToolResult)?=null, cameraStatus: (Boolean) -> Unit = {}): Unit = coroutineScope {
        val host="generativelanguage.googleapis.com"
        val url=HttpUrl.Builder().scheme("https").host(host)
            .addEncodedPathSegments("ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent")
            .addQueryParameter("key",services.secret("gemini")).build()
        val incoming=Channel<JSONObject>(64)
        val connected=CompletableDeferred<Unit>()
        val socket=sockets.newWebSocket(Request.Builder().url(url).build(),object : WebSocketListener() {
            override fun onOpen(ws: WebSocket,r: Response) { connected.complete(Unit) }
            private fun receive(ws: WebSocket, text: String) {
                try {
                    val msg=JSONObject(text)
                    // Only glasses with native live playback use the provider's PCM.
                    msg.optJSONObject("serverContent")?.let { content ->
                        if (!nativeAudio) content.remove("modelTurn")
                        if(content.length()==0) return
                    }
                    if(!incoming.trySend(msg).isSuccess) ws.cancel()
                } catch (_: Exception) { ws.cancel() }
            }
            override fun onMessage(ws: WebSocket,text: String) = receive(ws,text)
            override fun onMessage(ws: WebSocket,bytes: ByteString) = receive(ws,bytes.utf8())
            override fun onClosing(ws: WebSocket,code: Int,reason: String) { ws.close(code,null); incoming.close() }
            override fun onFailure(ws: WebSocket,t: Throwable,r: Response?) {
                val error=IllegalStateException("Gemini Live connection failed"+(r?.code?.let { " (HTTP $it)" } ?: "")+".")
                connected.completeExceptionally(error); incoming.close(error)
            }
        })
        fun send(key:String,value:JSONObject) { check(socket.send(JSONObject().put(key,value).toString())) { "Live connection closed." } }
        try {
            val warming=prepareCamera?.let { prepare -> async { prepare() } }
            withTimeout(12000) {
                connected.await()
                val setup=JSONObject().put("model","models/"+GEMINI_NATIVE_VIDEO_MODEL)
                    .put("generationConfig",JSONObject().put("responseModalities",JSONArray().put("AUDIO")))
                    .put("outputAudioTranscription",JSONObject())
                    .put("systemInstruction",JSONObject().put("parts",JSONArray().put(JSONObject().put("text",
                        task+" Respond in the selected language, using current visible evidence. "+
                            VISUAL_SESSION_POLICY+
                            (if(visualTool!=null) VISUAL_GOAL_GUIDANCE+"Use save_visual_note and add_person_to_meet only on explicit request. Do not infer identity from a face. " else "")+
                            "If asked about something uncertain, explain the uncertainty. Never certify a path is safe or clear. "+
                            services.primaryLanguage.rule))))
                if(visualTool!=null) {
                    val declarations=JSONArray()
                    for(name in listOf("save_visual_note","ask_conference_guide","return_to_guide")) {
                        val fields=JSONObject().put("request",JSONObject().put("type","STRING").put("description",
                            if(name=="save_visual_note") "The wearer's note, preserving their wording and language." else "The wearer's request in their language."))
                            .put("context",JSONObject().put("type","STRING").put("description","Relevant observed text and uncertainty."))
                        val declaration=JSONObject().put("name",name)
                        if(name=="return_to_guide") declaration.put("description","End live guidance and go back to the Guide when the wearer asks to stop, end, or go back.")
                        if(name=="ask_conference_guide") declaration.put("description","Hand a request to change the wearer's plan or saved items to the Guide, which asks them to confirm.")
                        if(name=="save_visual_note") declaration.put("description","Save a note about the current view to the wearer's Collection.")
                        declarations.put(declaration.put("parameters",JSONObject().put("type","OBJECT")
                            .put("properties",fields).put("required",JSONArray(listOf("request","context")))))
                    }
                    declarations.put(JSONObject().put("name","set_goal")
                        .put("description","Record what you watch for and help with. Call it before replying whenever the wearer states a goal or changes it, such as only telling them about certain things or finding a person.")
                        .put("parameters",JSONObject().put("type","OBJECT").put("properties",JSONObject()
                            .put("goal",JSONObject().put("type","STRING").put("description","The wearer's goal in their words and language."))
                            .put("watch_for",JSONObject().put("type","STRING").put("description","Full name of a person the wearer wants to find, without affiliation; empty otherwise.")))
                            .put("required",JSONArray(listOf("goal")))))
                    for(name in LIVE_PROGRAM_TOOLS) {
                        val description=when(name) {
                            "find_author_sessions" -> "Find where and when a named author or presenter is presenting, and whether it is in progress now. Supply only the full name."
                            "search_program" -> "Find published sessions by title, topic or affiliation. Separate several terms with |."
                            "read_program_details" -> "Look up a published paper, presentation or session by title, ID or author name."
                            else -> "Read the wearer's planned sessions with times and rooms."
                        }
                        val fields=JSONObject().put("argument",JSONObject().put("type","STRING").put("description","Name, title or search terms; empty for read_plan."))
                        declarations.put(JSONObject().put("name",name).put("description",description)
                            .put("parameters",JSONObject().put("type","OBJECT").put("properties",fields)))
                    }
                    val inspection=JSONObject().put("request",JSONObject().put("type","STRING").put("description","The specific question, in the wearer's language."))
                        .put("kind",JSONObject().put("type","STRING").put("enum",JSONArray(listOf("poster","slide","badge","scene"))))
                    declarations.put(JSONObject().put("name","inspect_current_view")
                        .put("description","Hand the current subject to Guide for a detailed still-image reading on the wearer's request.")
                        .put("parameters",JSONObject().put("type","OBJECT").put("properties",inspection).put("required",JSONArray(listOf("kind","request")))))
                    val contact=JSONObject().put("type","OBJECT").put("properties",JSONObject()
                        .put("name",JSONObject().put("type","STRING").put("description","Visible name or attendee's chosen label"))
                        .put("affiliation",JSONObject().put("type","STRING"))
                        .put("note",JSONObject().put("type","STRING").put("description","The attendee's note in their own words")))
                        .put("required",JSONArray(listOf("name")))
                    val fields=JSONObject().put("people",JSONObject().put("type","ARRAY").put("items",contact))
                        .put("source",JSONObject().put("type","STRING").put("enum",JSONArray(listOf("current_view","previous_observation"))))
                        .put("context",JSONObject().put("type","STRING").put("description","Briefly describe the people in the selected view"))
                    declarations.put(JSONObject().put("name","add_person_to_meet")
                        .put("description","Show a confirmation card with the chosen people, their notes and the relevant camera frame.")
                        .put("parameters",JSONObject().put("type","OBJECT").put("properties",fields)
                            .put("required",JSONArray(listOf("people","source","context")))))
                    setup.put("tools",JSONArray().put(JSONObject().put("functionDeclarations",declarations)))
                }
                // Proactive video lets the model speak when the scene changes, not only after detected speech.
                setup.put("proactivity",JSONObject().put("proactiveAudio",true).put("proactiveVideo",true))
                if(nativeAudio) {
                    setup.put("inputAudioTranscription",JSONObject())
                    setup.put("contextWindowCompression",JSONObject().put("slidingWindow",JSONObject()))
                    setup.put("realtimeInputConfig",JSONObject()
                        .put("activityHandling","START_OF_ACTIVITY_INTERRUPTS")
                        .put("automaticActivityDetection",if(manualVoice) JSONObject().put("disabled",true)
                            else JSONObject().put("prefixPaddingMs",300).put("silenceDurationMs",1050)))
                }
                send("setup",setup)
                check(incoming.receive().has("setupComplete")) { "Gemini rejected the model or session setup." }
                android.util.Log.i("GuideLiveTiming","Visual session opened with $GEMINI_NATIVE_VIDEO_MODEL")
            }
            var wearerRequested=false
            var delivering = false
            var pendingSince=0L
            var turnRevision = 0L
            var isQuestion = false
            var capturing = false
            var expectingManualReply = false
            var submittedAt=0L
            var audioBytes=0
            var canceledManualReply = false
            var automaticTurnOpen = false
            /** When the glasses reported the wearer's speech before the provider did; 0 once confirmed. */
            var localStartAt = 0L
            var usableStreak = 0
            var cameraReady = false
            var reportedDark = false
            val cameraStartedAt = SystemClock.elapsedRealtime()
            if(manualVoice) setActivity={ open ->
                if (open != capturing) {
                    capturing=open
                    wearerRequested=!open
                    if(open) {audioBytes=0;submittedAt=0} else {
                        submittedAt=SystemClock.elapsedRealtime()
                        android.util.Log.i("GuideLiveTiming","Manual audio submitted: ${audioBytes*1000L/32000} ms PCM")
                    }
                    expectingManualReply=!open
                    if(open) { canceledManualReply=false;question=null;pendingSince=0L }
                    else pendingSince=SystemClock.elapsedRealtime()
                    val event=JSONObject().put(if(open) "activityStart" else "activityEnd",JSONObject())
                    if(!socket.send(JSONObject().put("realtimeInput",event).toString())) {
                        incoming.close(IllegalStateException("Live session closed."))
                    }
                }
            }
            if(manualVoice) cancelActivity={
                if(capturing) {
                    canceledManualReply=true
                    speechActivity(false)
                    wearerRequested=false
                    expectingManualReply=false
                    pendingSince=0
                }
            }
            if(nativeAudio) microphone=microphoneCallback@{ pcm ->
                if(!manualVoice || capturing) {
                    if(socket.queueSize()>512*1024) {
                        incoming.close(IllegalStateException("Audio upload stalled. Reconnect to continue."));return@microphoneCallback
                    }
                    if(socket.send(realtimeMedia("audio","audio/pcm;rate=16000",pcm))) audioBytes+=pcm.size
                    else incoming.close(IllegalStateException("Live audio connection closed."))
                }
            }
            warming?.await()
            ready()
            var lastSentFrame:ByteArray?=null
            var observationFrame:ByteArray?=null
            var replyFrame:ByteArray?=null
            val producer=launch {
                var streamedFrames=0
                var lastFrameAt=SystemClock.elapsedRealtime()
                while(isActive) {
                    val now=SystemClock.elapsedRealtime()
                    // The provider never heard speech after the glasses did (a cough, a nearby voice): reopen replies.
                    if(localStartAt!=0L && now-localStartAt>4000) {
                        localStartAt=0L; automaticTurnOpen=false
                        android.util.Log.i("GuideLiveTiming","Glasses speech start was not confirmed")
                        voiceEnded()
                    }
                    // A visual session may answer with silence when nothing relevant is in view yet.
                    if(pendingSince!=0L && !automaticTurnOpen && !delivering && now-pendingSince>=10000) {
                        pendingSince=0L; isQuestion=false
                    }
                    check(pendingSince==0L || now-pendingSince<30000) { "Live observation timed out." }
                    val prompt = question
                    val canAsk = !capturing && !automaticTurnOpen && !delivering && canRespond() && pendingSince==0L && prompt!=null
                    val requestedAt = revision
                    val image = frame()
                    if (requestedAt != revision) continue
                    if(image!=null) lastFrameAt=SystemClock.elapsedRealtime()
                    else if(nativeAudio && SystemClock.elapsedRealtime()-lastFrameAt>10000)
                        error("No fresh image from the glasses camera.")
                    if (image != null) {
                        val usable = if (!cameraReady)
                            withContext(Dispatchers.Default) { usableVisualFrame(image) } else true
                        if (requestedAt != revision) continue
                        if (!cameraReady) {
                            usableStreak=if (usable) usableStreak+1 else 0
                            if (usableStreak>=2) {
                                cameraReady=true
                                cameraStatus(true)
                                android.util.Log.i("GuideVideo","Visual Assistant received usable camera frames")
                            } else {
                                if (!reportedDark && now-cameraStartedAt>=2800) {
                                    reportedDark=true
                                    cameraStatus(false)
                                    android.util.Log.i("GuideVideo","Visual Assistant is waiting for usable exposure")
                                }
                                delay(80)
                                continue
                            }
                        }
                        if(socket.queueSize()>48*1024) {delay(100);continue}
                        if (!canAsk || !canRespond() || prompt==null) {
                            val message=withContext(Dispatchers.Default) { realtimeMedia("video","image/jpeg",image) }
                            check(socket.send(message)) { "Live connection closed." }
                            lastSentFrame=image
                            if(++streamedFrames%15==1)
                                android.util.Log.i("GuideLiveTiming","Visual input frames=$streamedFrames, microphone active=${capturing || automaticTurnOpen}")
                            delay(1000)
                            continue
                        }
                        question = null
                        turnRevision = requestedAt
                        isQuestion = true
                        wearerRequested=questionFromWearer
                        pendingSince=SystemClock.elapsedRealtime()
                        val message = prompt
                        val jpeg=JSONObject().put("mimeType","image/jpeg").put("data",Base64.encodeToString(image,Base64.NO_WRAP))
                        val parts=JSONArray().put(JSONObject().put("inlineData",jpeg))
                            .put(JSONObject().put("text",message))
                        val turn=JSONObject().put("role","user").put("parts",parts)
                        send("clientContent",JSONObject().put("turns",JSONArray().put(turn)).put("turnComplete",true))
                        lastSentFrame=image
                    }
                    delay(if (image == null) 100 else 1000)
                }
            }
            try {
                val text=StringBuilder()
                val heard=StringBuilder()
                var heardSpeechStart=false
                var deliveredAudio=false
                var partsSeen=0
                var pcmParts=0
                var lastMime=""
                fun wearerSpeaking() = capturing || automaticTurnOpen
                fun replyAllowed() = !wearerSpeaking() && !canceledManualReply
                val completed=mutableMapOf<String,JSONObject>()
                if(nativeAudio && !manualVoice) localSpeechStart={
                    if(!automaticTurnOpen) {
                        automaticTurnOpen=true
                        heardSpeechStart=true
                        localStartAt=SystemClock.elapsedRealtime()
                        android.util.Log.i("GuideLiveTiming","Glasses detected speech start")
                        voiceStarted()
                    }
                }
                for (msg in incoming) {
                    check(!msg.has("error") && !msg.has("goAway")) { "Live session ended. Confirm to reconnect." }
                    val calls=msg.optJSONObject("toolCall")?.optJSONArray("functionCalls")
                    if(calls!=null && visualTool!=null) {
                        val responses=JSONArray()
                        var handoff=false
                        for(i in 0 until calls.length()) {
                            val call=calls.getJSONObject(i)
                            val id=call.getString("id")
                            val name=call.getString("name")
                            val response=completed[id] ?: run {
                                val args=call.optJSONObject("args") ?: JSONObject()
                                val source=if(args.optString("source")=="previous_observation") observationFrame else lastSentFrame
                                val result=if(wearerRequested && !handoff && (name in setOf("inspect_current_view","save_visual_note","ask_conference_guide","return_to_guide","add_person_to_meet","set_goal") || name in LIVE_PROGRAM_TOOLS))
                                    visualTool(name,args,heard.toString().trim(),source)
                                else VisualToolResult("Tool unavailable.")
                                handoff=handoff || result.handoff
                                JSONObject().put("id",id).put("name",name).put("response",JSONObject().put("result",result.message))
                                    .also { completed[id]=it }
                            }
                            responses.put(response)
                        }
                        send("toolResponse",JSONObject().put("functionResponses",responses))
                        if(handoff) return@coroutineScope
                    }
                    if (nativeAudio && !manualVoice) {
                        when(msg.optJSONObject("voiceActivity")?.optString("type")) {
                            "ACTIVITY_START" -> if(!automaticTurnOpen) {
                                automaticTurnOpen=true
                                heardSpeechStart=true
                                android.util.Log.i("GuideLiveTiming","Gemini detected speech start")
                                voiceStarted()
                            } else if(localStartAt!=0L) {
                                android.util.Log.i("GuideLiveTiming","Gemini confirmed speech start after ${SystemClock.elapsedRealtime()-localStartAt} ms")
                                localStartAt=0L
                            }
                            "ACTIVITY_END" -> if(automaticTurnOpen) {
                                automaticTurnOpen=false
                                localStartAt=0L
                                android.util.Log.i("GuideLiveTiming","Gemini detected speech end")
                                voiceEnded()
                            }
                        }
                    }
                    val server=msg.optJSONObject("serverContent") ?: continue
                    val discarded=server.optBoolean("interrupted")
                    if (discarded) {
                        text.clear();replyFrame=null
                        deliveredAudio=false
                        if(nativeAudio) {
                            android.util.Log.i("GuideLiveTiming","Gemini interrupted its response")
                            interrupted()
                        }
                    }
                    if (!discarded && replyFrame==null && (server.has("outputTranscription") || server.has("modelTurn")))
                        replyFrame=lastSentFrame
                    if(!discarded && !wearerSpeaking())
                        server.optJSONObject("outputTranscription")?.let { text.append(it.optString("text")) }
                    if(nativeAudio) {
                        server.optJSONObject("modelTurn")?.optJSONArray("parts")?.let { parts ->
                            partsSeen+=parts.length()
                            for(i in 0 until parts.length()) {
                                val blob=parts.optJSONObject(i)?.optJSONObject("inlineData")
                                if(blob!=null) {
                                    lastMime=blob.optString("mimeType")
                                    if(lastMime.startsWith("audio/pcm")) pcmParts++
                                }
                            }
                        }
                        server.optJSONObject("inputTranscription")?.let {
                            heard.append(it.optString("text"))
                            if(!manualVoice && heard.isNotBlank()) wearerRequested=true
                        }
                        if(!discarded && replyAllowed()) {
                            server.optJSONObject("modelTurn")?.optJSONArray("parts")?.let { parts ->
                                for(i in 0 until parts.length()) {
                                    val blob=parts.optJSONObject(i)?.optJSONObject("inlineData") ?: continue
                                    if(blob.optString("mimeType").startsWith("audio/pcm")) {
                                        if (!deliveredAudio) {
                                            if (!isQuestion && !expectingManualReply && !heardSpeechStart && heard.isBlank())
                                                android.util.Log.i("GuideLiveTiming","Gemini began a visual reply without user input")
                                            else android.util.Log.i("GuideLiveTiming","Gemini began a requested visual reply")
                                        }
                                        if(submittedAt>0) {
                                            android.util.Log.i("GuideLiveTiming","First reply PCM after submit: ${SystemClock.elapsedRealtime()-submittedAt} ms")
                                            submittedAt=0
                                        }
                                        deliveredAudio=true
                                        audio(Base64.decode(blob.getString("data"),Base64.NO_WRAP))
                                    }
                                }
                            }
                        }
                    }
                    check(text.length<=16000 && heard.length<=16000)
                    if (server.optBoolean("turnComplete")) {
                        val spoken=text.toString().trim()
                        if(nativeAudio && (spoken.isNotBlank() || partsSeen>0))
                            android.util.Log.i("GuideLiveTiming","Visual response: parts=$partsSeen, pcmParts=$pcmParts, delivered=$deliveredAudio, mime=$lastMime, transcriptChars=${spoken.length}, requested=${isQuestion || expectingManualReply || heard.isNotBlank()}")
                        if(logLiveTranscripts) android.util.Log.d("GuideLiveText","heard='${heard.toString().trim()}' said='$spoken'")
                        partsSeen=0;pcmParts=0;lastMime=""
                        val user=if(discarded) "" else heard.toString().trim()
                        val valid=!discarded && when {
                            nativeAudio -> replyAllowed()
                            !isQuestion -> turnRevision==revision && canRespond()
                            else -> turnRevision==revision
                        }
                        val responded=deliveredAudio || spoken.isNotEmpty() || isQuestion || expectingManualReply || user.isNotEmpty()
                        if(valid && (deliveredAudio || !nativeAudio && spoken.isNotBlank()) && replyFrame!=null) observationFrame=replyFrame
                        val hadAudio=deliveredAudio
                        val directlyRequested=isQuestion || expectingManualReply || heardSpeechStart || user.isNotBlank()
                        replyFrame=null
                        text.clear();pendingSince=0
                        deliveredAudio=false
                        if (!discarded && !automaticTurnOpen) { heard.clear(); heardSpeechStart=false }
                        if(valid && manualVoice) expectingManualReply=false
                        if (valid && user.isNotEmpty()) userSpeech(user)
                        if (valid && responded) {
                            delivering = true
                            try {
                                if(nativeAudio && !hadAudio) {
                                    // No playable PCM: do not turn a transcript into a new spoken
                                    // observation, change voice, or flash the HUD on every frame.
                                    if(directlyRequested) answer("")
                                } else answer(spoken)
                            } finally { delivering=false }
                        }
                        if(!discarded && !capturing) wearerRequested=false
                        isQuestion=false
                        if(!capturing) canceledManualReply=false
                    }
                }
                error("Live session closed.")
            } finally { producer.cancel() }
        } finally { microphone=null; setActivity=null; cancelActivity=null; localSpeechStart=null; socket.cancel(); incoming.cancel() }
    }
}

internal fun usableVisualFrame(jpeg: ByteArray): Boolean {
    val bitmap = android.graphics.BitmapFactory.decodeByteArray(jpeg,0,jpeg.size,
        android.graphics.BitmapFactory.Options().apply { inSampleSize=4 }) ?: return false
    try {
        var sum=0
        var bright=0
        for (y in 0..5) for (x in 0..7) {
            val pixel=bitmap.getPixel((2*x+1)*bitmap.width/16,(2*y+1)*bitmap.height/12)
            val luma=(54*android.graphics.Color.red(pixel)+183*android.graphics.Color.green(pixel)+19*android.graphics.Color.blue(pixel))/256
            sum+=luma
            if(luma>=32) bright++
        }
        return sum>=48*11 || bright>=3
    } finally { bitmap.recycle() }
}
