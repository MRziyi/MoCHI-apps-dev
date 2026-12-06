package org.mochiapps.glasses.companion

import android.test.InstrumentationTestCase
import org.mochiapps.glasses.shared.SpeechBlock
import java.util.Random
import java.util.zip.Deflater
import java.util.zip.Inflater

@Suppress("DEPRECATION")
class SpeechBlockTest : InstrumentationTestCase() {
    fun testIndependentBlocksPreserveEveryByte() {
        val enc = Deflater(Deflater.BEST_SPEED, true)
        val dec = Inflater(true)
        try {
            val noise = ByteArray(8199).also { Random(4).nextBytes(it) }
            for (source in listOf(ByteArray(8199), noise)) {
                for (size in listOf(1, 64, 920, 4096, 8192)) {
                    val packet = SpeechBlock.encode(source, 7, size, enc)
                    assertTrue(packet.size <= size)
                    assertTrue(SpeechBlock.decode(packet, size, dec).contentEquals(source.copyOfRange(7, 7 + size)))
                    if (source !== noise && size >= 920) assertTrue(packet.size < size)
                }
            }
            val packed = SpeechBlock.encode(ByteArray(4096), 0, 4096, enc)
            assertTrue(runCatching { SpeechBlock.decode(packed, 1024, dec) }.isFailure)
        } finally { enc.end(); dec.end() }
    }
}
