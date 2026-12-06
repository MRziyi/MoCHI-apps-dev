package org.mochiapps.glasses.shared

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

/** Shared sound vocabulary for the phone, the glasses and the guided examples. */
object InteractionSound {
    enum class Kind(val label: String, val description: String) {
        VOICE_START("Microphone open", "Two rising notes. Start speaking."),
        VOICE_END("Microphone closed", "Two falling notes. Your voice turn has ended."),
        ACCEPTED("Confirmed", "A bright chord. Your action was accepted."),
        CANCELED("Canceled", "A low knock. The interaction has stopped."),
        RECOGNIZING("Recognizing speech", "Three quick notes. The Guide is recognizing your words."),
        WORKING("Working", "A single quiet tick. Processing or observation is still active."),
        THINKING("Thinking", "A short, quiet bubbling sound while the model prepares its reply."),
        WAITING("Conversation open", "Two gentle, even pulses every few seconds. The conversation is still open and the Guide is waiting for you. In hands-free, just speak; otherwise, tap to talk."),
        LISTENING("Listening", "One soft rising note. In hands-free conversation, the Guide has finished and is listening: just speak."),
        /** Practice only: the step was done right. */
        PRACTICE_DONE("Well done", "Three quick rising notes. In practice, you did the step right."),
        /** Practice only: the step needs another try. */
        PRACTICE_RETRY("Try again", "Two soft, low notes going down. In practice, that was not the expected action.")
    }

    private const val RATE = 16000
    private val main = Handler(Looper.getMainLooper())

    private fun pluck(ms: Int, level: Double, vararg pitches: Int): ShortArray {
        val length = RATE * ms / 1000
        return ShortArray(length) { i ->
            val t = i.toDouble() / RATE
            val envelope = minOf(1.0, i / 75.0, (length - 1 - i) / 160.0) * exp(-2.8 * i / length)
            val sample = pitches.sumOf { hz ->
                val angle = 2 * PI * hz * t
                sin(angle) + 0.18 * sin(2 * angle) + 0.06 * sin(3 * angle)
            } / pitches.size
            (22000 * level * envelope * sample).toInt().toShort()
        }
    }

    private fun bubble(ms: Int, low: Int, high: Int): ShortArray {
        val length=RATE*ms/1000
        return ShortArray(length) { i ->
            val t=i.toDouble()/RATE
            val envelope=sin(PI*i/length)*exp(-1.6*i/length)
            val phase=2*PI*(low*t+(high-low)*t*i/(2*length))
            (4300*envelope*(sin(phase)+.16*sin(2*phase))).toInt().toShort()
        }
    }

    private fun gap(ms: Int) = ShortArray(RATE * ms / 1000)
    private val samples = mapOf(
        Kind.VOICE_START to (pluck(65, .77, 523) + gap(14) + pluck(93, .82, 880)),
        Kind.VOICE_END to (pluck(68, .73, 784) + gap(20) + pluck(120, .77, 392)),
        Kind.ACCEPTED to pluck(245, .96, 659, 831, 988),
        Kind.CANCELED to pluck(155, .9, 245, 307),
        Kind.RECOGNIZING to (pluck(42, .68, 740) + gap(28) + pluck(42, .68, 988) + gap(28) + pluck(65, .7, 740)),
        Kind.WORKING to pluck(58, .42, 1200),
        Kind.THINKING to (bubble(86,260,515)+gap(23)+bubble(102,315,655)+gap(27)+bubble(76,285,530)),
        Kind.WAITING to (pluck(95, .50, 587) + gap(115) + pluck(95, .50, 587)),
        Kind.LISTENING to (pluck(70, .40, 659) + gap(10) + pluck(110, .44, 988)),
        Kind.PRACTICE_DONE to (pluck(70, .62, 784) + gap(12) + pluck(70, .66, 988) + gap(12) + pluck(150, .72, 1319)),
        Kind.PRACTICE_RETRY to (pluck(120, .58, 330) + gap(40) + pluck(170, .55, 262))
    )

    /** Building an AudioTrack takes 85-140 ms on the glasses; cues are built here, never on the caller's thread. */
    private val worker by lazy { Handler(android.os.HandlerThread("InteractionSound").apply { start() }.looper) }
    private val passive = setOf(Kind.WAITING, Kind.THINKING, Kind.WORKING, Kind.RECOGNIZING)

    @Volatile private var cueEndsAt = 0L
    /** Advanced by [stopPassive], so a passive cue still being built when it is called never starts. */
    @Volatile private var passiveEpoch = 0
    private var pendingRecognition: Runnable? = null
    private var activeTrack: AudioTrack? = null
    private var activeKind: Kind? = null

    private var listener: ((Boolean) -> Unit)? = null

    /** True while a cue may still be audible. */
    val playing: Boolean get() = android.os.SystemClock.elapsedRealtime() < cueEndsAt

    @Synchronized
    fun stopPassive() {
        passiveEpoch++
        pendingRecognition?.let(worker::removeCallbacks); pendingRecognition = null
        if (activeKind in passive) releaseActive()
    }

    private fun releaseActive(completed: Boolean = false) {
        activeTrack?.release()
        activeTrack = null
        activeKind = null
        val finished = listener
        listener = null
        finished?.let { main.post { it(completed) } }
    }

    /** Plays [kind] soon, in call order. [finished] runs on the main thread. */
    fun play(kind: Kind, gain: Float = 1f, finished: ((Boolean) -> Unit)? = null) {
        val epoch = passiveEpoch
        worker.post { playNow(kind, gain, finished, epoch) }
    }

    private fun playNow(kind: Kind, gain: Float, finished: ((Boolean) -> Unit)?, epoch: Int) {
        fun stale() = kind in passive && epoch != passiveEpoch
        synchronized(this) {
            pendingRecognition?.let(worker::removeCallbacks); pendingRecognition = null
            if (stale()) { finished?.let { main.post { it(false) } }; return }
            val remaining = cueEndsAt - android.os.SystemClock.elapsedRealtime()
            if (kind == Kind.RECOGNIZING && activeKind == Kind.VOICE_END && remaining > 0) {
                val next = Runnable { playNow(kind, gain, finished, epoch) }
                pendingRecognition = next
                worker.postDelayed(next, remaining)
                return
            }
        }
        val pcm = samples.getValue(kind)
        val output = try {
            AudioTrack.Builder().setAudioAttributes(AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                .setAudioFormat(AudioFormat.Builder().setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(pcm.size * 2).build()
        } catch (_: RuntimeException) { synchronized(this) { releaseActive() }; finished?.let { main.post { it(false) } }; return }
        synchronized(this) {
            releaseActive()
            if (stale()) { output.release(); finished?.let { main.post { it(false) } }; return }
            try {
                check(output.write(pcm, 0, pcm.size) == pcm.size)
                output.setVolume(gain.coerceIn(0f,1f))
                output.play()
            } catch (_: RuntimeException) { output.release(); finished?.let { main.post { it(false) } }; return }
            PlaybackTap.samples?.let { tap ->
                val buffer=java.nio.ByteBuffer.allocate(pcm.size*2).order(java.nio.ByteOrder.LITTLE_ENDIAN)
                pcm.forEach { buffer.putShort((it*gain).toInt().toShort()) }
                tap(output,android.os.SystemClock.elapsedRealtimeNanos()/1000,buffer.array(),RATE,1,1f)
            }
            cueEndsAt = android.os.SystemClock.elapsedRealtime() + pcm.size * 1000L / RATE + 30
            activeTrack = output
            activeKind = kind
            listener = finished
            android.util.Log.i("MoCHI-GlassesFeedback", "Played ${kind.name}")
            if (finished == null) {
                worker.postDelayed({ synchronized(this) { if (activeTrack === output) releaseActive() } }, 500)
                return
            }
            val deadline = android.os.SystemClock.elapsedRealtime() + 2000
            val check = object : Runnable {
                override fun run() = synchronized(this@InteractionSound) {
                    if (activeTrack === output) {
                        val heard = output.playbackHeadPosition >= pcm.size
                        if (heard || android.os.SystemClock.elapsedRealtime() >= deadline) releaseActive(heard)
                        else worker.postDelayed(this, 25)
                    }
                    Unit
                }
            }
            worker.postDelayed(check, pcm.size * 1000L / RATE + 40)
        }
    }
}
