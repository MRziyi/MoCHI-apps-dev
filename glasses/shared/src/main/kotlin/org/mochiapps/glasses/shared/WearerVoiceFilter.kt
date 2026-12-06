package org.mochiapps.glasses.shared

/**
 * Keeps an open microphone to a live model limited to the wearer's own voice.
 *
 * A live model takes any voice it hears as a turn: nearby conversations start replies and cut off
 * what it was saying. The filter passes audio only while [SpeechGate] hears the wearer, starting
 * with the moment before they began. After they stop, it sends [tailMs] of silence so the model's
 * own turn detection closes the turn. Everything else stays on the glasses.
 */
class WearerVoiceFilter(wearerLevel: Float?, private val tailMs: Int = 1200) {
    private val gate = SpeechGate().also { gate -> wearerLevel?.let(gate::remember) }
    private var silenceLeft = 0

    /** True while the wearer's speech is being passed on. */
    val open get() = gate.mode == SpeechGate.Mode.TURN

    /** The wearer may be starting to speak; [open] follows if they are. See [SpeechGate.onset]. */
    val onset get() = !open && gate.onset

    /** Smoothed microphone level, 0..1, for the HUD waveform. */
    val level get() = gate.level

    /**
     * Feeds 16 kHz PCM16 mono; returns the audio to send, possibly empty. [playback] is true while
     * the glasses speaker plays the model's reply, so its echo does not count as the wearer.
     */
    fun process(pcm: ByteArray, playback: Boolean): ByteArray {
        val wasOpen = open
        val event = gate.process(pcm, playback)
        return when {
            !wasOpen && (event == SpeechGate.Event.START || event == SpeechGate.Event.BARGE_IN) -> {
                silenceLeft = 0
                gate.beginTurn(true)
                gate.preRoll()
            }
            wasOpen && event != SpeechGate.Event.NONE -> {
                gate.listen()
                silenceLeft = tailMs * SpeechGate.RATE * 2 / 1000
                pcm
            }
            wasOpen -> pcm
            silenceLeft > 0 -> {
                val n = minOf(pcm.size, silenceLeft) and -2
                silenceLeft -= n
                ByteArray(n)
            }
            else -> EMPTY
        }
    }

    private companion object { val EMPTY = ByteArray(0) }
}
