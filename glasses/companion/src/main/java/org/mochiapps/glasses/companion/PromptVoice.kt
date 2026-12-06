package org.mochiapps.glasses.companion

import android.content.Context
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import kotlinx.coroutines.*
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** Uses the same TTS instance as replies, including its selected voice, language and speech rate. */
internal class PromptVoice(private val context: Context, private val speaker: () -> TextToSpeech?) {
    private val jobs = ConcurrentHashMap<String, CompletableDeferred<Boolean>>()
    private val streams = ConcurrentHashMap<String, PcmSynthesis>()
    fun begin(id: String?, rate: Int, format: Int, channels: Int) { id?.let { streams[it]?.begin(rate, format, channels) } }
    fun audio(id: String?, pcm: ByteArray) { id?.let { streams[it]?.audio(pcm) } }

    suspend fun readHud(text: String, rate: Float, id: Long, glasses: Eyewear) = coroutineScope {
        val stream = PcmSynthesis()
        val transfer = async(Dispatchers.IO) { glasses.playPcm(id, stream) }
        try {
            synthesize(text, rate, stream) { file ->
                stream.packets.close()
                if (!transfer.await() && !withContext(Dispatchers.IO) { glasses.playWavePcm(file, id) })
                    glasses.playHudClip(file, id)
            }
        } finally { stream.packets.cancel(); transfer.cancel() }
    }
    fun finished(id: String?, ok: Boolean): Boolean =
        id?.let { jobs[it]?.complete(ok) } ?: false

    suspend fun <T> synthesize(text:String,rate:Float,stream:PcmSynthesis? = null,use:suspend (File)->T):T {
        val tts=checkNotNull(speaker())
        val file=File.createTempFile("hud-", ".wav", context.cacheDir)
        val id="cue-"+UUID.randomUUID()
        val done=CompletableDeferred<Boolean>()
        jobs[id]=done
        if (stream != null) streams[id] = stream
        try {
            tts.setSpeechRate(rate)
            check(tts.synthesizeToFile(text,Bundle(),file,id)==TextToSpeech.SUCCESS)
            check(withTimeout(10000){ done.await() })
            return use(file)
        } finally { streams.remove(id); jobs.remove(id);file.delete() }
    }
}
