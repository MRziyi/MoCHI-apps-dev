package org.mochiapps.glasses.shared

import java.util.zip.Deflater
import java.util.zip.Inflater

/** Each block can be decoded immediately. Equal wire and PCM sizes denote an uncompressed block. */
internal object SpeechBlock {
    const val LIMIT = 8192

    fun encode(input: ByteArray, offset: Int, size: Int, encoder: Deflater): ByteArray {
        require(size in 1..LIMIT && offset >= 0 && offset <= input.size - size)
        encoder.reset()
        encoder.setInput(input, offset, size)
        encoder.finish()
        val out = ByteArray(size)
        val n = encoder.deflate(out)
        if (encoder.finished() && n + 64 < size) return out.copyOf(n)
        return if (offset == 0 && size == input.size) input else input.copyOfRange(offset, offset + size)
    }

    fun decode(input: ByteArray, pcmSize: Int, decoder: Inflater): ByteArray {
        require(pcmSize in 1..LIMIT && input.size in 1..pcmSize)
        if (input.size == pcmSize) return input
        decoder.reset()
        decoder.setInput(input)
        val out = ByteArray(pcmSize)
        check(decoder.inflate(out) == pcmSize && decoder.finished() && decoder.remaining == 0)
        return out
    }
}
