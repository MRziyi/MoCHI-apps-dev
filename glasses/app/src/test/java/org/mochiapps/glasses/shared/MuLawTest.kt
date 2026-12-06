package org.mochiapps.glasses.shared

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.sin
import kotlin.math.sqrt

class MuLawTest {
    private fun pcm(samples: IntArray) = ByteArray(samples.size * 2).also { b ->
        samples.forEachIndexed { i, s -> b[i * 2] = s.toByte(); b[i * 2 + 1] = (s shr 8).toByte() }
    }
    private fun samples(b: ByteArray) = IntArray(b.size / 2) { ((b[it * 2].toInt() and 255) or (b[it * 2 + 1].toInt() shl 8)).toShort().toInt() }

    @Test fun halvesTheSizeAndKeepsSpeechClear() {
        val input = IntArray(16000) { (9000 * sin(2 * PI * 220 * it / 16000) + 3000 * sin(2 * PI * 1250 * it / 16000)).toInt() }
        val coded = MuLaw.encode(pcm(input))
        assertEquals(input.size, coded.size)
        val output = samples(MuLaw.decode(coded))
        var signal = 0.0; var noise = 0.0
        for (i in input.indices) { signal += input[i].toDouble() * input[i]; val e = (input[i] - output[i]).toDouble(); noise += e * e }
        assertTrue("SNR above 30 dB", 10 * log10(signal / noise) > 30)
    }

    @Test fun keepsSilenceAndExtremes() {
        val output = samples(MuLaw.decode(MuLaw.encode(pcm(intArrayOf(0, 32767, -32768, 1, -1)))))
        assertTrue(abs(output[0]) <= 8)
        assertTrue(output[1] > 30000 && output[2] < -30000)
        assertTrue(abs(output[3]) <= 8 && abs(output[4]) <= 8)
    }

    @Test fun encodesARangeOfALargerBuffer() {
        val all = pcm(IntArray(100) { it * 100 })
        assertEquals(10, MuLaw.encode(all, 20, 20).size)
        val rms = sqrt(samples(MuLaw.decode(MuLaw.encode(all, 20, 20))).map { it.toDouble() * it }.average())
        assertTrue(rms in 1000.0..2000.0)
    }
}
