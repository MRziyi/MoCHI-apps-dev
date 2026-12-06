package org.mochiapps.glasses.shared

import android.annotation.SuppressLint
import android.content.Context
import android.media.*
import android.os.SystemClock
import kotlinx.coroutines.*
import java.util.concurrent.atomic.AtomicBoolean

/** Explicitly bounded, device-local microphone. PCM16 mono at 16 kHz on the wire. */
object VoiceCapture {
    const val RATE = 16000
    const val LIMIT_MS = 15000L
    const val MAX_BYTES = 480000
    // The first 180 ms of mic input are discarded below so the start motif is not transcribed.
    fun cue(start: Boolean) = InteractionSound.play(if (start) InteractionSound.Kind.VOICE_START else InteractionSound.Kind.VOICE_END)

    /**
     * Demo input for debuggable builds: the next recording streams this 16 kHz mono PCM16 file in
     * real time instead of the microphone, then sends the turn as a second two-finger tap would.
     */
    @Volatile var injectNext: java.io.File? = null

    private suspend fun replay(file: java.io.File, finish: AtomicBoolean, ready: suspend () -> Unit, signal: suspend (Boolean) -> Unit,
                               onCaptured: suspend () -> Unit, frame: suspend (ByteArray) -> Unit) {
        val data = file.readBytes()
        signal(true); ready()
        android.util.Log.i("MoCHI-Demo", "Injected utterance ${file.name}: ${data.size / 32} ms")
        val started = SystemClock.elapsedRealtime()
        var offset = 0
        while (offset < data.size && !finish.get()) {
            currentCoroutineContext().ensureActive()
            val n = minOf(3200, data.size - offset) and 0x7ffffffe
            if (n <= 0) break
            frame(data.copyOfRange(offset, offset + n))
            offset += n
            val due = started + offset / 32L
            val wait = due - SystemClock.elapsedRealtime()
            if (wait > 0) delay(wait)
        }
        finish.set(true)
        onCaptured(); signal(false)
    }

    @SuppressLint("MissingPermission")
    suspend fun record(context: Context, glasses: Boolean, finish: AtomicBoolean, ready: suspend () -> Unit,
                       signal: suspend (Boolean) -> Unit = { cue(it) },
                       continuous: Boolean = false, onCaptured:suspend ()->Unit = {},
                       feed: kotlinx.coroutines.channels.ReceiveChannel<ByteArray>? = null,
                       frame: suspend (ByteArray) -> Unit) = withContext(Dispatchers.IO) {
        injectNext?.let { file -> injectNext = null; replay(file, finish, ready, signal, onCaptured, frame); return@withContext }
        if (feed != null) {
            // Hands-free: the glasses already listen; the turn's audio arrives through the feed.
            signal(true); ready()
            while (!finish.get()) {
                val pcm = feed.receiveCatching().getOrNull() ?: break
                if (!finish.get()) frame(pcm)
            }
            finish.set(true)
            onCaptured(); signal(false)
            return@withContext
        }
        if(glasses) {
            var start=0L
            GlassesMic.listen(context,continuous,opened={
                signal(true);start=SystemClock.elapsedRealtime();ready()
            },finished={finish.get() || !continuous && SystemClock.elapsedRealtime()-start>=LIMIT_MS}) { pcm ->
                if(SystemClock.elapsedRealtime()-start>=180 && !finish.get()) frame(pcm)
            }
            onCaptured();signal(false)
            return@withContext
        }
        fun create(mask: Int, size: Int): AudioRecord = AudioRecord.Builder()
            .setAudioSource(when {
                continuous -> MediaRecorder.AudioSource.VOICE_COMMUNICATION
                else -> MediaRecorder.AudioSource.VOICE_RECOGNITION
            })
            .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(mask).build())
            .setBufferSizeInBytes(size).build()
        val channels=1
        val mic=create(AudioFormat.CHANNEL_IN_MONO,maxOf(8192,AudioRecord.getMinBufferSize(RATE,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT)))
        val echo = if (continuous && android.media.audiofx.AcousticEchoCanceler.isAvailable()) {
            runCatching { android.media.audiofx.AcousticEchoCanceler.create(mic.audioSessionId)?.apply { enabled=true } }.getOrNull()
        } else null
        var finishedNormally = false
        try {
            val device = context.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_INPUTS)
                .firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }
            if (device != null) mic.setPreferredDevice(device)
            mic.startRecording()
            check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "Microphone unavailable." }
            if (!glasses) check(mic.routedDevice?.type == AudioDeviceInfo.TYPE_BUILTIN_MIC) { "Phone microphone unavailable." }
            signal(true)
            val started = SystemClock.elapsedRealtime()
            val buf = ByteArray(3200 * channels)
            var bytes = 0
            ready()
            suspend fun capture() {
                while (!finish.get() && (continuous || (SystemClock.elapsedRealtime() - started < LIMIT_MS && bytes < MAX_BYTES))) {
                    currentCoroutineContext().ensureActive()
                    val n = mic.read(buf, 0, buf.size, AudioRecord.READ_NON_BLOCKING)
                    check(n >= 0) { "Microphone stopped responding." }
                    if (n == 0) { delay(25); continue }
                    if (SystemClock.elapsedRealtime() - started < 180) continue
                    val samples = if(continuous) n / (channels * 2) else minOf(n / (channels * 2), (MAX_BYTES - bytes) / 2)
                    val mono = ByteArray(samples * 2)
                    for (i in 0 until samples) {
                        mono[i*2] = buf[i*channels*2]; mono[i*2+1] = buf[i*channels*2+1]
                    }
                    if (mono.isNotEmpty()) { frame(mono); if(!continuous) bytes += mono.size }
                }
            }
            if(continuous) capture() else withTimeoutOrNull(LIMIT_MS) { capture() }
            finishedNormally = true
            onCaptured()
        } finally {
            runCatching { mic.stop() }; echo?.release(); mic.release()
            if (finishedNormally && currentCoroutineContext().isActive) signal(false)
        }
    }
}
