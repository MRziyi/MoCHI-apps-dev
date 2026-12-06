package org.mochiapps.glasses.companion

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import kotlin.random.Random

/** The bulk frame conversion places every sample where the earlier per-pixel conversion did. */
class UprightNv21Test {
    /** The earlier conversion, per pixel, as it read strided planes. */
    private fun reference(p: YuvPlanes, rotation: Int): ByteArray {
        val w = p.w; val h = p.h
        val data = ByteArray(w * h * 3 / 2)
        listOf(p.y, p.u, p.v).forEachIndexed { channel, src ->
            val sub = if (channel == 0) 1 else 2
            val width = w / sub; val height = h / sub
            for (y in 0 until height) for (x in 0 until width) {
                val dst = when (rotation) {
                    90 -> x * height + height - 1 - y
                    180 -> (height - 1 - y) * width + width - 1 - x
                    270 -> (width - 1 - x) * height + y
                    else -> y * width + x
                }
                val offset = if (channel == 0) dst else w * h + dst * 2 + (if (channel == 1) 1 else 0)
                data[offset] = src[y * width + x]
            }
        }
        return data
    }

    private fun planes(w: Int, h: Int, seed: Int): YuvPlanes {
        val r = Random(seed)
        return YuvPlanes(w, h, r.nextBytes(w * h), r.nextBytes(w * h / 4), r.nextBytes(w * h / 4))
    }

    @Test fun matchesTheEarlierConversionForEveryRotation() {
        for (rotation in listOf(0, 90, 180, 270)) {
            val p = planes(64, 48, rotation)
            val (data, width) = uprightNv21(p, rotation)
            assertArrayEquals("rotation $rotation", reference(p, rotation), data)
            assertEquals(if (rotation % 180 == 0) 64 else 48, width)
        }
    }

    @Test fun turnsTheTopLeftCornerClockwise() {
        val p = YuvPlanes(4, 2, ByteArray(8).also { it[0] = 9 }, ByteArray(2), ByteArray(2))
        // A quarter turn clockwise puts the top-left pixel at the top right of a 2-wide image.
        assertEquals(9, uprightNv21(p, 90).first[1].toInt())
    }
}
