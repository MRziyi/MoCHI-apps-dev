package org.mochiapps.glasses.shared

/**
 * G.711 μ-law: 8-bit speech samples, half the size of PCM16 and far smaller than Base64 PCM.
 * The live microphone uses it so the wearer's voice does not crowd the camera video off the
 * Bluetooth link. Speech recognition quality is that of a good phone call.
 */
object MuLaw {
    private const val BIAS = 0x84
    private const val CLIP = 32635

    /** PCM16 little-endian mono to one μ-law byte per sample. */
    fun encode(pcm: ByteArray, offset: Int = 0, size: Int = pcm.size - offset): ByteArray {
        val out = ByteArray(size / 2)
        for (i in out.indices) {
            val at = offset + i * 2
            var sample = ((pcm[at].toInt() and 255) or (pcm[at + 1].toInt() shl 8)).toShort().toInt()
            val sign = if (sample < 0) 0x80 else 0
            if (sample < 0) sample = -sample
            if (sample > CLIP) sample = CLIP
            sample += BIAS
            var exponent = 7
            var mask = 0x4000
            while (exponent > 0 && sample and mask == 0) { exponent--; mask = mask shr 1 }
            val mantissa = (sample shr (exponent + 3)) and 0x0f
            out[i] = (sign or (exponent shl 4) or mantissa).inv().toByte()
        }
        return out
    }

    /** μ-law bytes back to PCM16 little-endian mono. */
    fun decode(ulaw: ByteArray): ByteArray {
        val out = ByteArray(ulaw.size * 2)
        for (i in ulaw.indices) {
            val u = ulaw[i].toInt().inv() and 255
            val exponent = (u shr 4) and 7
            val magnitude = ((((u and 0x0f) shl 3) + BIAS) shl exponent) - BIAS
            val sample = if (u and 0x80 != 0) -magnitude else magnitude
            out[i * 2] = sample.toByte(); out[i * 2 + 1] = (sample shr 8).toByte()
        }
        return out
    }
}
