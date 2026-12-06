package org.mochiapps.glasses.companion

import android.test.InstrumentationTestCase
import kotlinx.coroutines.*
import okhttp3.*
import okio.ByteString
import org.json.JSONObject

@Suppress("DEPRECATION")
class ServiceIntegrationTest : InstrumentationTestCase() {
    private val ctx get() = instrumentation.context

    fun testActivationIsNotAVisualGoalAndOneShotPosterDoesNotStartLive() {
        for(command in listOf("启用 Visual Assistant","不，我的意思是启用Visual Agent。","Open the vision agent","打开视觉助手")) {
            assertEquals("", visualGoal(command))
            assertEquals("", routeVisualTool(GuideDecision("","start_visual_assistant","Watch the scene"),command).argument)
        }
        val wrong=GuideDecision("","start_visual_assistant","Read the poster")
        assertEquals("look",routeVisualTool(wrong,"帮我看看这个 poster 的内容").tool)
        assertEquals("poster",routeVisualTool(wrong,"").focus)
        assertEquals("start_visual_assistant",routeVisualTool(wrong.copy(tool="update_profile"),"启用视觉助手").tool)
        assertEquals("start_visual_assistant",routeVisualTool(wrong,"Watch this poster and alert me when it changes").tool)
        assertEquals("look",routeVisualTool(wrong,"用视觉助手解释这张海报的内容").tool)
        val next=routeVisualTool(wrong.copy(argument="我看完了，请再带我找下一张海报。"),"我看完了，请再带我找下一张海报。")
        assertEquals("start_visual_assistant",next.tool)
        assertTrue(next.argument.contains("下一张海报"))
        assertEquals("Find a tissue box",visualGoal("Find a tissue box"))
    }

    fun testPrimaryLanguageSurvivesRestartAndReachesGuideAndPhotoRequests() = runBlocking {
        val config=ModelServices(ctx)
        val prior=config.primaryLanguage
        try {
            for(language in ReplyLanguage.entries) {
                config.chooseLanguage(language)
                val restored=ModelServices(ctx)
                assertEquals(language,restored.primaryLanguage)
                val guide=Guide(restored,transport={ _,request ->
                    val messages=request.getJSONArray("messages")
                    assertEquals(language.rule,messages.getJSONObject(0).getString("content"))
                    assertEquals("user",messages.getJSONObject(messages.length()-1).getString("role"))
                    JSONObject("""{"choices":[{"message":{"content":"{\"text\":\"Badge read.\"}"}}]}""")
                })
                assertTrue(guide.voiceInstructions("").contains(language.rule))
                guide.describe(byteArrayOf(1),GlassAction.Person,"Read my badge")
            }
        } finally { config.chooseLanguage(prior) }
    }

    fun testPersonalKeyIsEncryptedReplaceableAndRemovable() = runBlocking {
        check(ctx.packageName.endsWith(".test"))
        val config=ModelServices(ctx)
        val marker="synthetic-test-credential"
        config.verify("openai",marker) { provider,key -> assertEquals("openai",provider);assertEquals(marker,key) }
        assertTrue(config.verified("openai"))
        assertEquals(marker,ModelServices(ctx).secret("openai"))
        val prefs=ctx.getSharedPreferences("model_services",0)
        assertFalse(prefs.all.values.any { it.toString().contains(marker) })
        config.saveModel("gpt-6.2-sol")
        assertTrue(config.verified("openai"))
        assertTrue(runCatching { config.verify("openai","wrong") { _,_ -> error("Rejected") } }.isFailure)
        assertEquals(marker,config.secret("openai"))
        config.forget("openai")
        assertFalse(config.configured("openai"))
        assertFalse(config.verified("openai"))
        assertEquals("gpt-6.2-sol",config.openModel)
    }

    fun testLegacyKeyNeedsOnlyVerificationAndSavingModelNeverVerifiesKey() = runBlocking {
        val config=ModelServices(ctx)
        config.forget("openai")
        config.saveModel("gpt-5.4-mini")
        assertFalse(config.configured("openai"))
        config.verify("openai","test-only-legacy") { _,_ -> }
        ctx.getSharedPreferences("model_services",0).edit().remove("openai_verified").commit()
        assertFalse(config.verified("openai"))
        config.verify("openai","") { _,key -> assertEquals("test-only-legacy",key) }
        assertTrue(config.verified("openai"))
        assertEquals("gpt-5.4-mini",config.openModel)
        config.forget("openai")
    }

    fun testInterruptEventWithoutTurnCompleteStillDeliversNextVisualAnswer() = runBlocking {
        val config=ModelServices(ctx)
        config.verify("gemini","test-only"){ _,_ -> }
        val reply=CompletableDeferred<String>()
        lateinit var listener:WebSocketListener
        lateinit var socket:WebSocket
        val factory=object:WebSocket.Factory {
            override fun newWebSocket(request:Request,l:WebSocketListener):WebSocket {
                listener=l
                socket=object:WebSocket {
                    override fun request()=request
                    override fun queueSize()=0L
                    override fun send(bytes:ByteString)=false
                    override fun send(text:String):Boolean {
                        if(JSONObject(text).has("setup")) {
                            val pro=JSONObject(text).getJSONObject("setup").getJSONObject("proactivity")
                            assertTrue(pro.getBoolean("proactiveVideo"))
                            // Proactive audio lets the model leave sounds that are not meant for it unanswered.
                            assertTrue(pro.optBoolean("proactiveAudio"))
                            l.onMessage(this,"""{"setupComplete":{}}""")
                        }
                        return true
                    }
                    override fun cancel() {}
                    override fun close(code:Int,reason:String?)=true
                }
                l.onOpen(socket,Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(101).message("test").build())
                return socket
            }
        }
        val live=GeminiLive(config,factory)
        val job=launch {
            live.run("test",{null},ready={
                live.speechActivity(true)
                listener.onMessage(socket,"""{"serverContent":{"interrupted":true}}""")
                live.speechActivity(false)
                listener.onMessage(socket,"""{"serverContent":{"outputTranscription":{"text":"Turn clockwise"},"modelTurn":{"parts":[{"inlineData":{"mimeType":"audio/pcm;rate=24000","data":"AQIDBA=="}}]},"turnComplete":true}}""")
            },canRespond={true},answer={reply.complete(it)},nativeAudio=true,manualVoice=true)
        }
        try {assertEquals("Turn clockwise",withTimeout(3000){reply.await()})} finally {job.cancelAndJoin()}
    }

    fun testLiveHandshakeFrameQuestionAndCancel() = runBlocking {
        val config=ModelServices(ctx)
        config.verify("gemini","test-only") { _,_ -> }
        // A mid-grey frame passes the exposure check, so the camera counts as ready.
        val jpeg=java.io.ByteArrayOutputStream().also { out ->
            android.graphics.Bitmap.createBitmap(64,48,android.graphics.Bitmap.Config.ARGB_8888)
                .apply { eraseColor(android.graphics.Color.GRAY) }
                .compress(android.graphics.Bitmap.CompressFormat.JPEG,80,out)
        }.toByteArray()
        val closed=CompletableDeferred<Unit>()
        val answered=CompletableDeferred<String>()
        var connections=0
        var streamed=0
        var ready=false
        val factory=object:WebSocket.Factory {
            override fun newWebSocket(request:Request, listener:WebSocketListener):WebSocket {
                connections++
                assertEquals("generativelanguage.googleapis.com",request.url.host)
                val socket=object:WebSocket {
                    override fun request()=request
                    override fun queueSize()=0L
                    override fun send(bytes:ByteString)=error("Unexpected binary request")
                    override fun send(text:String):Boolean {
                        val j=JSONObject(text)
                        when {
                            j.has("setup") -> {
                                val setup=j.getJSONObject("setup")
                                assertTrue(setup.has("outputAudioTranscription"))
                                assertTrue(setup.getJSONObject("systemInstruction").toString().contains(config.primaryLanguage.rule))
                                assertEquals("models/"+GEMINI_NATIVE_VIDEO_MODEL,setup.getString("model"))
                                assertTrue(setup.getJSONObject("proactivity").optBoolean("proactiveVideo"))
                                listener.onMessage(this,"""{"setupComplete":{}}""")
                            }
                            j.has("realtimeInput") -> {
                                assertTrue(ready)
                                assertEquals("image/jpeg",j.getJSONObject("realtimeInput").getJSONObject("video").getString("mimeType"))
                                streamed++
                            }
                            j.has("clientContent") -> {
                                assertTrue(ready)
                                val parts=j.getJSONObject("clientContent").getJSONArray("turns").getJSONObject(0).getJSONArray("parts")
                                val frame=parts.getJSONObject(0).getJSONObject("inlineData")
                                assertEquals("image/jpeg",frame.getString("mimeType"))
                                assertEquals(android.util.Base64.encodeToString(jpeg,android.util.Base64.NO_WRAP),frame.getString("data"))
                                assertEquals("What did you see?",parts.getJSONObject(1).getString("text"))
                                listener.onMessage(this,JSONObject().put("serverContent",JSONObject()
                                    .put("outputTranscription",JSONObject().put("text","The poster ahead."))).toString())
                                listener.onMessage(this,"""{"serverContent":{"turnComplete":true}}""")
                            }
                            else -> fail("Unexpected message")
                        }
                        return true
                    }
                    override fun close(code:Int,reason:String?)=true
                    override fun cancel() { closed.complete(Unit) }
                }
                listener.onOpen(socket,Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(101).message("Upgrade").build())
                return socket
            }
        }
        val live=GeminiLive(config,factory)
        val job=launch { live.run("Find posters.",{jpeg},{ready=true},{true},answer={ answered.complete(it) }) }
        try {
            kotlinx.coroutines.delay(1500)
            assertTrue(streamed>=1)
            live.ask("What did you see?")
            assertEquals("The poster ahead.",withTimeout(4000){answered.await()})
            assertEquals(1,connections)
        }
        finally { job.cancelAndJoin(); config.forget("gemini") }
        assertTrue(closed.isCompleted)
    }
}
