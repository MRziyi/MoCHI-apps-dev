package org.mochiapps.glasses.companion

import android.media.AudioFormat
import kotlinx.coroutines.channels.Channel

/** Binder callbacks may outrun Bluetooth. Buffer at most one bounded utterance. */
internal class PcmSynthesis(capacity: Int = Channel.UNLIMITED) {
    var rate = 0; private set
    var channels = 0; private set
    private var total = 0
    val packets = Channel<ByteArray>(capacity)

    @Synchronized fun begin(sampleRate: Int, format: Int, count: Int) {
        if (format == AudioFormat.ENCODING_PCM_16BIT && sampleRate in 8000..48000 && count in 1..2) {
            rate = sampleRate
            channels = count
        }
    }
    @Synchronized fun audio(bytes: ByteArray) {
        if (rate == 0 || bytes.isEmpty()) return
        total += bytes.size
        DemoReplay.audio(rate, bytes)
        if (total > 6 * 1024 * 1024) packets.close(IllegalStateException("Speech clip too long"))
        else packets.trySend(bytes.copyOf())
    }
}
