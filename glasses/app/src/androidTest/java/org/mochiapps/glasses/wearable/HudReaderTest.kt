package org.mochiapps.glasses.wearable

import android.test.InstrumentationTestCase
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@Suppress("DEPRECATION")
class HudReaderTest : InstrumentationTestCase() {
    fun testRecordedSpeechTempoKeepsPitch() {
        for(inputRate in listOf(16000,22050,24000,48000)) for(speed in listOf(.75f,1f,1.5f,2f)) {
            val processor=RecordedPcm(inputRate,1,speed,24000)
            val out=java.io.ByteArrayOutputStream()
            val total=inputRate*2
            val chunk=inputRate/50
            for(start in 0 until total step chunk) {
                val count=minOf(chunk,total-start)
                val bytes=java.nio.ByteBuffer.allocate(count*2).order(java.nio.ByteOrder.LITTLE_ENDIAN)
                for(i in 0 until count) bytes.putShort((12000*kotlin.math.sin(2*Math.PI*440*(start+i)/inputRate)).toInt().toShort())
                out.write(processor.input(bytes.array()))
            }
            out.write(processor.finish())
            val pcm=java.nio.ByteBuffer.wrap(out.toByteArray()).order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            val size=pcm.remaining()
            val duration=size/24000.0
            assertTrue("duration at $inputRate Hz $speed x: $duration",kotlin.math.abs(duration-2.0/speed)<.085)
            var crossings=0
            val from=2400
            val end=size-2400
            for(i in from+1 until end) if(pcm[i-1]<0 && pcm[i]>=0)crossings++
            val pitch=crossings*24000.0/(end-from)
            assertTrue("pitch at $inputRate Hz $speed x: $pitch",kotlin.math.abs(pitch-440)<12)
        }
    }

    fun testRepeatedCardSharesOneRequestAndCancelInvalidatesItsReceipt() {
        val context = instrumentation.targetContext
        val sent = mutableListOf<JSONObject>()
        instrumentation.runOnMainSync {
            val reader = HudReader(context, SetupVoice(context)) { sent.add(it) }
            try {
                reader.display("Guide", "Swipe forward to confirm.")
                reader.display("Guide", "Swipe forward to confirm.", 42)
                reader.display("Guide", "Swipe forward to confirm.", 42)
                assertEquals(listOf("readHud"), sent.map { it.getString("type") })
                assertEquals("Swipe forward to confirm.", sent.first().getString("text"))
                val old = sent.first().getLong("id")
                reader.cancel()
                reader.receive(JSONObject().put("type", "hudFailed").put("token", old))
                assertEquals(listOf("readHud", "cancelHudRead", "speechCanceled"), sent.map { it.getString("type") })
                assertEquals(42L, sent.last().getLong("token"))
            } finally { reader.cancel() }
        }
    }

    fun testPersonDecisionReadsSaveGestureAtEndOfOneUtterance() {
        instrumentation.runOnMainSync {
            val ctx=instrumentation.targetContext
            val sent=mutableListOf<JSONObject>()
            val reader=HudReader(ctx,SetupVoice(ctx)) { sent.add(it) }
            val hint="Swipe forward with two fingers to save, or back to cancel."
            try {
                repeat(2) { reader.display("Add person","Avery · University",28,hint) }
                val text=sent.single().getString("text")
                assertTrue(text.contains("Avery · University"))
                assertTrue(text.endsWith(hint))
            } finally { reader.cancel() }
        }
    }

    fun testNewCardImmediatelySupersedesReceiptedSpeech() {
        val sent=mutableListOf<JSONObject>()
        instrumentation.runOnMainSync {
            val ctx=instrumentation.targetContext
            val reader=HudReader(ctx,SetupVoice(ctx)) { sent.add(it) }
            try {
                reader.display("Guide","Previous answer",17)
                val old=sent.first().getLong("id")
                reader.display("Continue conversation","Resume this conversation?",29)
                assertEquals(listOf("readHud","cancelHudRead","speechCanceled","readHud"),sent.map {it.getString("type")})
                assertEquals(17L,sent[2].getLong("token"))
                reader.receive(JSONObject().put("type","hudFailed").put("token",old))
                assertEquals(4,sent.size)
            } finally {reader.cancel()}
        }
    }

    fun testLocalFallbackAndLateReceiptAfterCompletedRead() {
        val context = instrumentation.targetContext.createDeviceProtectedStorageContext()
        val sent = mutableListOf<JSONObject>()
        lateinit var reader: HudReader
        try {
            instrumentation.runOnMainSync {
                reader = HudReader(context, SetupVoice(context)) { sent.add(it) }
                reader.display("Talk to Guide", "")
                repeat(2) {
                    val token = sent.last().getLong("id")
                    reader.receive(JSONObject().put("type", "hudFailed").put("token", token))
                }
            }
            val heard = kotlinx.coroutines.runBlocking {
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) {
                    kotlinx.coroutines.withTimeout(10000) { reader.awaitVisible() }
                }
            }
            assertTrue(heard)
            instrumentation.runOnMainSync {
                reader.display("Talk to Guide", "", 29)
                assertEquals(listOf("readHud", "readHud", "finished"), sent.map { it.getString("type") })
                assertEquals(29L, sent.last().getLong("token"))
                assertTrue(sent.last().getBoolean("ok"))
                val tip = "Swipe forward to confirm."
                reader.display("Talk to Guide", "", tip = tip)
                assertEquals(tip, sent.last().getString("text"))
                val count = sent.size
                reader.display("Talk to Guide", "", tip = tip)
                assertEquals(count, sent.size)
            }
        } finally { instrumentation.runOnMainSync { reader.cancel() } }
    }

    fun testPcmStartsBeforeTheEndPacketAndFinishesAfterDrain() {
        val ctx = instrumentation.targetContext
        val started = CountDownLatch(1)
        val finished = CountDownLatch(1)
        var id = 0L
        lateinit var reader: HudReader
        fun packet(type: String) = JSONObject().put("type", type).put("token", id)
        try {
            instrumentation.runOnMainSync {
                reader = HudReader(ctx, SetupVoice(ctx)) {
                    when (it.optString("type")) {
                        "readHud" -> id = it.getLong("id")
                        "playing" -> started.countDown()
                        "finished" -> if (it.getBoolean("ok")) finished.countDown()
                    }
                }
                reader.display("Guide", "Progressive speech", 12)
                reader.receive(packet("pcmStart").put("rate", 16000).put("channels", 1))
                reader.receive(packet("pcmBlock").put("bytes", ByteArray(8192)))
            }
            assertTrue("No playback before EOF", started.await(3, TimeUnit.SECONDS))
            assertEquals(1L, finished.count)
            instrumentation.runOnMainSync { reader.receive(packet("pcmEnd")) }
            assertTrue("Missing playback completion", finished.await(3, TimeUnit.SECONDS))
        } finally { instrumentation.runOnMainSync { reader.cancel() } }
    }

    fun testSystemBackIsUnconsumedAndSingleSwipesTurnPages() {
        val keys = HudBackInput()
        val actions = mutableListOf<String>()
        fun tap(code: Int) {
            for (action in listOf(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP)) {
                val consumed = keys.handle(android.view.KeyEvent(0, 100, action, code, 0),
                    { actions.add("previous") }, { actions.add("next") })
                if (code == android.view.KeyEvent.KEYCODE_BACK) assertFalse(consumed)
            }
        }
        tap(android.view.KeyEvent.KEYCODE_BACK)
        tap(android.view.KeyEvent.KEYCODE_DPAD_LEFT); tap(android.view.KeyEvent.KEYCODE_DPAD_UP)
        tap(android.view.KeyEvent.KEYCODE_DPAD_RIGHT); tap(android.view.KeyEvent.KEYCODE_DPAD_DOWN)
        assertEquals(listOf("previous", "next"), actions)
    }

    fun testDuplicateBackwardBroadcastOnlyMovesBackOnce() {
        val swipe=HudBackSwipe()
        assertTrue(swipe.accept(1000))
        assertFalse(swipe.accept(1034))
        assertFalse(swipe.accept(1093))
        assertTrue(swipe.accept(1500))
    }

    fun testCaptureHudKeepsGraphicsAndLeavesCameraVisible() {
        instrumentation.runOnMainSync {
            val view=org.mochiapps.glasses.shared.HudCardView(instrumentation.targetContext)
            view.display("Guide","A readable answer")
            view.measure(android.view.View.MeasureSpec.makeMeasureSpec(420,android.view.View.MeasureSpec.EXACTLY),
                android.view.View.MeasureSpec.UNSPECIFIED)
            view.layout(0,0,420,view.measuredHeight)
            val bitmap=android.graphics.Bitmap.createBitmap(view.width,view.height,android.graphics.Bitmap.Config.ARGB_8888)
            view.drawForCapture(android.graphics.Canvas(bitmap))
            assertEquals(0,android.graphics.Color.alpha(bitmap.getPixel(390,view.height/2)))
            assertTrue((0 until view.height).any { y -> (0 until 220).any { x -> android.graphics.Color.green(bitmap.getPixel(x,y))>100 } })
            view.draw(android.graphics.Canvas(bitmap))
            assertTrue(android.graphics.Color.alpha(bitmap.getPixel(390,view.height/2))>200)
        }
    }

    fun testPlanGlyphsStayInOneRowWithAccessibleNames() {
        instrumentation.runOnMainSync {
            val view=org.mochiapps.glasses.shared.HudCardView(instrumentation.targetContext)
            view.display("Confirm plan","Add the session?",gestures=listOf(
                org.mochiapps.glasses.shared.HudCardView.GestureHint(org.mochiapps.glasses.shared.HudCardView.Gesture.FORWARD,"Confirm"),
                org.mochiapps.glasses.shared.HudCardView.GestureHint(org.mochiapps.glasses.shared.HudCardView.Gesture.BACK,"Cancel")))
            view.measure(android.view.View.MeasureSpec.makeMeasureSpec(260,android.view.View.MeasureSpec.EXACTLY),
                android.view.View.MeasureSpec.makeMeasureSpec(0,android.view.View.MeasureSpec.UNSPECIFIED))
            val inner=view.getChildAt(1) as android.widget.LinearLayout
            val header=inner.getChildAt(0) as android.widget.LinearLayout
            val title=header.getChildAt(0) as android.widget.TextView
            val row=header.getChildAt(1) as android.widget.LinearLayout
            view.layout(0,0,view.measuredWidth,view.measuredHeight)
            assertEquals("Confirm plan",title.text.toString())
            assertTrue(title.measuredWidth>0 && row.left>=title.right)
            assertTrue(row.right<=header.width)
            assertEquals(android.widget.LinearLayout.HORIZONTAL,row.orientation)
            assertEquals(2,row.childCount)
            assertTrue(row.getChildAt(0).measuredWidth+row.getChildAt(1).measuredWidth <= inner.measuredWidth)
            assertEquals("Swipe forward with two fingers to confirm",row.getChildAt(0).contentDescription.toString())
            assertEquals("Swipe backward with two fingers to cancel",row.getChildAt(1).contentDescription.toString())
        }
    }

    fun testSwipeAndSingleTapDoNotOpenVoice() {
        val fired=CountDownLatch(1)
        fun send(key:Int,scan:Int) {
            for (action in listOf(android.view.KeyEvent.ACTION_DOWN,android.view.KeyEvent.ACTION_UP)) {
                val now=android.os.SystemClock.uptimeMillis()
                val event=android.view.KeyEvent(now,now,action,key,0,0,0,scan)
                HudVoiceTap.handle(event,fired::countDown)
            }
        }
        instrumentation.runOnMainSync {
            send(android.view.KeyEvent.KEYCODE_ENTER,28)
            send(android.view.KeyEvent.KEYCODE_NOTIFICATION,0)
        }
        assertFalse(fired.await(280,TimeUnit.MILLISECONDS))
        instrumentation.runOnMainSync {
            send(android.view.KeyEvent.KEYCODE_NOTIFICATION,204)
            send(android.view.KeyEvent.KEYCODE_DPAD_RIGHT,106)
            send(android.view.KeyEvent.KEYCODE_DPAD_DOWN,108)
        }
        assertFalse(fired.await(280,TimeUnit.MILLISECONDS))
        instrumentation.runOnMainSync { send(android.view.KeyEvent.KEYCODE_NOTIFICATION,204) }
        assertTrue("A standalone two-finger tap must still work",fired.await(2,TimeUnit.SECONDS))
    }

    fun testDelayedFirmwareSwipeAndEnterCannotStartOrSendVoice() {
        for (terminal in listOf("forward","back","enter")) {
            val fired=CountDownLatch(1)
            instrumentation.runOnMainSync {
                val now=android.os.SystemClock.uptimeMillis()
                HudVoiceTap.handle(android.view.KeyEvent(now,now,android.view.KeyEvent.ACTION_UP,
                    android.view.KeyEvent.KEYCODE_NOTIFICATION,0,0,0,204),fired::countDown)
            }
            Thread.sleep(if(terminal=="enter") 480 else 230)
            instrumentation.runOnMainSync {
                if(terminal=="enter") HudVoiceTap.handle(android.view.KeyEvent(android.view.KeyEvent.ACTION_DOWN,
                    android.view.KeyEvent.KEYCODE_ENTER),fired::countDown)
                else HudVoiceTap.direction()
            }
            assertFalse("Misclassified "+terminal,fired.await(620,TimeUnit.MILLISECONDS))
        }
    }

    fun testLongCardCanPageToEndAndPreservePageOnCaptionRefresh() {
        instrumentation.runOnMainSync {
            val view=org.mochiapps.glasses.shared.HudCardView(instrumentation.targetContext)
            val body=(view.getChildAt(1) as android.widget.LinearLayout).getChildAt(1) as android.widget.TextView
            val text=(1..22).joinToString("\n") { "Line $it." }
            fun measure() = view.measure(android.view.View.MeasureSpec.makeMeasureSpec(260,android.view.View.MeasureSpec.EXACTLY),
                android.view.View.MeasureSpec.makeMeasureSpec(0,android.view.View.MeasureSpec.UNSPECIFIED))
            view.display("Guide",text)
            measure()
            assertTrue(body.text.startsWith("Line 1."))
            assertFalse(body.text.contains("Line 8."))
            view.pageBy(1)
            assertTrue(body.text.startsWith("Line 8."))
            view.display("Guide",text+"\nLast line.")
            measure()
            assertTrue(body.text.startsWith("Line 8."))
            repeat(6) { view.pageBy(1) }
            assertTrue(body.text.contains("Last line."))
            view.pageBy(-1)
            assertFalse(body.text.contains("Last line."))
        }
    }

    private fun closeGuideInput() = GuideInputActivity.close()

    fun testGuideInputKeepsDisplayOnAboveTenSecondTimeout() {
        val ctx=instrumentation.targetContext
        val power=ctx.getSystemService(android.os.PowerManager::class.java)
        try {
            instrumentation.runOnMainSync { GuideInputActivity.show(ctx,{true},{}) }
            val deadline=android.os.SystemClock.elapsedRealtime()+6000
            while(!GuideInputActivity.ownsKeys && android.os.SystemClock.elapsedRealtime()<deadline) Thread.sleep(50)
            Thread.sleep(13500)
            assertTrue("Display slept while the Guide was active",power.isInteractive)
        } finally { instrumentation.runOnMainSync(::closeGuideInput) }
    }

    fun testNativePcmHonorsReadingSpeed() {
        fun play(speed: Double): Long {
            val done=CountDownLatch(1)
            var succeeded=false
            var duration=0L
            val start=android.os.SystemClock.elapsedRealtime()
            lateinit var stream:StreamedSpeech
            fun packet(type:String)=JSONObject().put("type",type).put("token",51L)
            try {
                instrumentation.runOnMainSync {
                    stream=StreamedSpeech({}, { _,ok ->
                        succeeded=ok;duration=android.os.SystemClock.elapsedRealtime()-start;done.countDown()
                    })
                    stream.receive(packet("pcmStart").put("rate",24000).put("channels",1).put("speed",speed))
                    repeat(12) {
                        stream.receive(packet("pcmBlock").put("bytes",ByteArray(4800)))
                    }
                    stream.receive(packet("pcmEnd"))
                }
                assertTrue("No playback receipt for speed $speed",done.await(8,TimeUnit.SECONDS))
                assertTrue("Playback failed at speed $speed",succeeded)
                return duration
            } finally { instrumentation.runOnMainSync { stream.stop() } }
        }
        val slower=play(.75)
        val faster=play(1.5)
        assertTrue("Expected faster playback; slow=$slower fast=$faster",slower-faster>250)
    }

    fun testPairingDirectionsCanPlayBeforePhoneConnects() {
        val voice = SetupVoice(instrumentation.targetContext.createDeviceProtectedStorageContext())
        val done = CountDownLatch(1)
        var completed = false
        instrumentation.runOnMainSync {
            voice.speak(listOf("Connect your phone first")) { completed = it; done.countDown() }
        }
        try {
            assertTrue("No offline setup audio", done.await(10, TimeUnit.SECONDS))
            assertTrue(completed)
        } finally { instrumentation.runOnMainSync { voice.stop() } }
    }
}
