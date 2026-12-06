package org.mochiapps.glasses.shared

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.pow
import kotlin.math.sin
import kotlin.random.Random

/** The live microphone passes the wearer's voice and holds back nearby talkers and the model's echo. */
class WearerVoiceFilterTest {
    private val rate = SpeechGate.RATE

    private fun speech(ms: Int, db: Double, seed: Int): DoubleArray {
        val r = Random(seed)
        val out = DoubleArray(rate * ms / 1000)
        val amp = 10.0.pow(db / 20) * 32768 * 1.6
        var i = 0
        var f0 = 110.0 + r.nextDouble() * 90
        while (i < out.size) {
            val syl = rate * (120 + r.nextInt(140)) / 1000
            val gap = rate * (30 + r.nextInt(70)) / 1000
            val loud = 0.5 + r.nextDouble() * 0.5
            for (k in 0 until syl) {
                if (i + k >= out.size) break
                val env = sin(PI * k / syl) * loud
                val t = (i + k).toDouble() / rate
                out[i + k] = amp * env * (sin(2 * PI * f0 * t) + 0.5 * sin(4 * PI * f0 * t)) / 1.5
            }
            i += syl + gap
            f0 = (f0 + r.nextDouble() * 20 - 10).coerceIn(90.0, 240.0)
        }
        return out
    }

    private fun noise(ms: Int, db: Double, seed: Int): DoubleArray {
        val r = Random(seed)
        val amp = 10.0.pow(db / 20) * 32768 * 1.73
        return DoubleArray(rate * ms / 1000) { (r.nextDouble() * 2 - 1) * amp }
    }

    private fun mix(a: DoubleArray, b: DoubleArray) = DoubleArray(maxOf(a.size, b.size)) { i ->
        (if (i < a.size) a[i] else 0.0) + (if (i < b.size) b[i] else 0.0)
    }

    private class Sent(val bytes: Int, val voiced: Int, val firstAtMs: Int?)

    /** Feeds 40 ms packets; counts the bytes sent and how many of them carry sound. */
    private fun run(filter: WearerVoiceFilter, audio: DoubleArray, playback: (Int) -> Boolean = { false }): Sent {
        val packet = rate * 40 / 1000
        var bytes = 0; var voiced = 0; var first: Int? = null
        var i = 0
        while (i < audio.size) {
            val n = minOf(packet, audio.size - i)
            val pcm = ByteArray(n * 2)
            for (k in 0 until n) {
                val v = audio[i + k].toInt().coerceIn(-32768, 32767)
                pcm[k * 2] = v.toByte(); pcm[k * 2 + 1] = (v shr 8).toByte()
            }
            val out = filter.process(pcm, playback(i * 1000 / rate))
            if (out.isNotEmpty() && first == null) first = i * 1000 / rate
            bytes += out.size
            voiced += out.toList().chunked(2).count { it[0].toInt() != 0 || it[1].toInt() != 0 }
            i += n
        }
        return Sent(bytes, voiced, first)
    }

    private val room = { ms: Int, seed: Int -> noise(ms, -62.0, seed) }

    @Test fun passesTheWearerWithTheMomentBeforeAndASilentTail() {
        val audio = room(1500, 1) + mix(room(2000, 2), speech(2000, -25.0, 3)) + room(6000, 4)
        val sent = run(WearerVoiceFilter(-28f), audio)
        assertTrue("wearer speech is sent", sent.voiced > rate * 2 * 3 / 2)
        // Detecting the onset takes a few syllables; the pre-roll sent with it covers them.
        assertTrue("sending starts at the wearer's onset: ${sent.firstAtMs}", sent.firstAtMs!! in 1500..2500)
        // Pre-roll, the speech and the pause that ends it, then 1.2 s of silence: nothing after that.
        assertTrue("the room is not streamed afterwards", sent.bytes < rate * 2 * 7)
    }

    @Test fun holdsBackANearbyConversation() {
        val audio = room(1500, 5) + mix(room(8000, 6), speech(8000, -47.0, 7))
        assertEquals(0, run(WearerVoiceFilter(-28f), audio).bytes)
    }

    @Test fun holdsBackTheModelsOwnVoice() {
        val audio = room(1500, 8) + mix(room(6000, 9), speech(6000, -44.0, 10))
        assertEquals(0, run(WearerVoiceFilter(-28f), audio) { it >= 1500 }.bytes)
    }

    @Test fun theWearerCanStillInterruptTheModel() {
        val echo = speech(6000, -44.0, 11)
        val audio = room(1500, 12) + mix(mix(room(6000, 13), echo), DoubleArray(rate * 3) + speech(2000, -24.0, 14))
        assertTrue(run(WearerVoiceFilter(-28f), audio) { it >= 1500 }.voiced > 0)
    }

    @Test fun worksBeforeTheWearersLevelIsKnown() {
        val audio = room(1500, 15) + mix(room(2000, 16), speech(2000, -25.0, 17)) + room(3000, 18)
        assertTrue(run(WearerVoiceFilter(null), audio).voiced > 0)
    }
}
