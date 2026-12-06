package org.mochiapps.glasses.companion

import org.mochiapps.glasses.shared.VoiceCapture

/** A conservative empty-input check, evaluated only when the user sends the turn. */
internal class VoiceActivity {
    private var energy = 0L
    private var samples = 0
    private var audibleWindows = 0
    val hasInput get() = audibleWindows >= 4

    fun observe(pcm: ByteArray) {
        if (hasInput) return
        val window = VoiceCapture.RATE / 50
        for (i in 0 until pcm.size - 1 step 2) {
            val sample = (pcm[i].toInt() and 255) or (pcm[i + 1].toInt() shl 8)
            energy += sample.toLong() * sample
            if (++samples == window) {
                if (energy >= window * 96L * 96) audibleWindows++
                samples = 0
                energy = 0
            }
        }
    }
}
