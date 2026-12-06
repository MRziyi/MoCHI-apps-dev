package org.mochiapps.glasses.companion

import android.test.InstrumentationTestCase
import kotlinx.coroutines.runBlocking
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.pow
import kotlin.math.sqrt

@Suppress("DEPRECATION")
class OfflineSpeechTest : InstrumentationTestCase() {
    fun testOfflineAndroidVoiceProducesSpeech() {
        val ctx=instrumentation.context
        val ready=java.util.concurrent.CountDownLatch(1)
        var ok=false
        val voice=android.speech.tts.TextToSpeech(ctx){ ok=it==android.speech.tts.TextToSpeech.SUCCESS; ready.countDown() }
        val audio=java.io.File.createTempFile("offline-check-",".wav",ctx.cacheDir)
        try {
            assertTrue(ready.await(10,java.util.concurrent.TimeUnit.SECONDS) && ok)
            assertTrue(selectInstalledVoice(voice))
            assertFalse(voice.voice.isNetworkConnectionRequired)
            val done=java.util.concurrent.CountDownLatch(1)
            voice.setOnUtteranceProgressListener(object:android.speech.tts.UtteranceProgressListener(){
                override fun onStart(id:String?)=Unit
                override fun onDone(id:String?) { done.countDown() }
                override fun onError(id:String?) { ok=false;done.countDown() }
            })
            val start=android.os.SystemClock.elapsedRealtime()
            assertEquals(android.speech.tts.TextToSpeech.SUCCESS,voice.synthesizeToFile("Your conference guide is ready.",
                android.os.Bundle(),audio,"offline-test"))
            assertTrue(done.await(8,java.util.concurrent.TimeUnit.SECONDS) && ok && audio.length()>512)
            android.util.Log.i("MoCHI-GlassesSpeechTest","Installed offline voice produced WAV in "+(android.os.SystemClock.elapsedRealtime()-start)+" ms")
        } finally { voice.shutdown();audio.delete() }
    }
    fun testConferenceCommands() = runBlocking {
        val ctx=instrumentation.context
        val recognizer=OfflineVoice(ctx)
        val phrases=mapOf("poster" to "read the poster","plan" to "what is my plan","discovery" to "start poster discovery")
        val clean=mutableListOf<String>()
        for((name,target) in phrases) {
            val wav=ctx.assets.open("speech/$name.wav").use { it.readBytes() }
            var offset=12
            while(String(wav,offset,4,Charsets.US_ASCII)!="data") {
                val size=ByteBuffer.wrap(wav,offset+4,4).order(ByteOrder.LITTLE_ENDIAN).int
                offset+=8+size+(size and 1)
            }
            val pcm=wav.copyOfRange(offset+8,wav.size)
            val start = android.os.SystemClock.elapsedRealtime()
            val result=recognizer.transcribe(pcm)
            val openMs = android.os.SystemClock.elapsedRealtime() - start
            val limitedStart = android.os.SystemClock.elapsedRealtime()
            val practice=recognizer.transcribe(pcm,phrases.values.toList())
            android.util.Log.i("MoCHI-GlassesAsrBench", "$name audioMs=${pcm.size / 32} openMs=$openMs practiceMs=${android.os.SystemClock.elapsedRealtime() - limitedStart}")
            clean.add(practice)
            val buffer=ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            val samples=ShortArray(buffer.remaining());buffer.get(samples)
            val sigma=sqrt(samples.map { it.toDouble()*it }.average())/10.0.pow(10.0/20)
            val random=java.util.Random(102)
            buffer.rewind()
            for(x in samples) buffer.put((x+sigma*random.nextGaussian()).toInt().coerceIn(-32768,32767).toShort())
            val noisy=recognizer.transcribe(pcm)
            android.util.Log.i("MoCHI-GlassesSpeechTest","fixture=$name clean=$result practice=$practice SNR10=$noisy target=$target")
        }
        assertEquals(phrases.values.toList(),clean)
    }
}
