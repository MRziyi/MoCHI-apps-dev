package org.mochiapps.glasses.shared

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.SystemClock
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.ReceiveChannel

/** Play PCM as it arrives, then wait for audible completion. Cancellation flushes the track. */
internal suspend fun playSpeechPcm(
    packets: ReceiveChannel<ByteArray>, rate:Int, channels:Int, speed:Float, bufferMs:Int=40,
    /** True while the caller has paused the reply: samples queue up but playback waits for it. */
    held:()->Boolean={ false },
    trackChanged:(AudioTrack?)->Unit={}, started:()->Unit={}
) = withContext(Dispatchers.IO) {
    val mask = if (channels == 1) AudioFormat.CHANNEL_OUT_MONO else AudioFormat.CHANNEL_OUT_STEREO
    val frameBytes = 2 * channels
    val minimum = AudioTrack.getMinBufferSize(rate, mask, AudioFormat.ENCODING_PCM_16BIT)
    require(minimum > 0)
    val track = AudioTrack.Builder().setAudioAttributes(AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(rate).setChannelMask(mask).build())
        .setBufferSizeInBytes(maxOf(minimum, rate * frameBytes / 5))
        .setTransferMode(AudioTrack.MODE_STREAM).build()
    data class Block(val position:Long,val pcm:ByteArray,var sent:Int=0)
    val recordingQueue=ArrayDeque<Block>()
    fun capturePlayed() {
        val tap=PlaybackTap.samples
        if(tap==null) { recordingQueue.clear();return }
        val head=(track.playbackHeadPosition.toLong() and 0xffffffffL)*frameBytes
        val now=SystemClock.elapsedRealtimeNanos()/1000
        while(recordingQueue.isNotEmpty()) {
            val block=recordingQueue.first()
            val end=(head-block.position).coerceIn(0,block.pcm.size.toLong()).toInt()
            if(end<=block.sent) break
            val lag=(head-block.position-block.sent).toDouble()/frameBytes/rate/speed
            tap(track,now-(lag*1000000).toLong(),block.pcm.copyOfRange(block.sent,end),rate,channels,speed)
            block.sent=end
            if(end==block.pcm.size) recordingQueue.removeFirst() else break
        }
    }
    try {
        // Rokid can recreate its native track when changing tempo. Do that before queuing samples.
        if (speed!=1f)
            track.playbackParams=android.media.PlaybackParams().allowDefaults().setPitch(1f).setSpeed(speed)
        if (android.os.Build.VERSION.SDK_INT >= 31) track.setStartThresholdInFrames(minOf(track.bufferCapacityInFrames, rate * bufferMs / 1000))
        val reported=java.util.concurrent.atomic.AtomicBoolean()
        fun reportStarted() { if(reported.compareAndSet(false,true)) started() }
        track.setPlaybackPositionUpdateListener(object : AudioTrack.OnPlaybackPositionUpdateListener {
            override fun onMarkerReached(output: AudioTrack) { reportStarted() }
            override fun onPeriodicNotification(output: AudioTrack) = Unit
        }, android.os.Handler(android.os.Looper.getMainLooper()))
        track.notificationMarkerPosition = 1
        trackChanged(track)
        var bytesWritten = 0L
        suspend fun notifyPlayback() {
            capturePlayed()
            if (!reported.get() && track.playbackHeadPosition != 0) {
                withContext(Dispatchers.Main.immediate) { reportStarted() }
            }
        }
        var tail = byteArrayOf()
        for (part in packets) {
            val packet = if (tail.isEmpty()) part else tail + part
            val aligned = packet.size - packet.size % frameBytes
            tail = if (aligned == packet.size) byteArrayOf() else packet.copyOfRange(aligned, packet.size)
            var offset = 0
            while (offset < aligned) {
                currentCoroutineContext().ensureActive()
                val n = track.write(packet, offset, aligned - offset, AudioTrack.WRITE_NON_BLOCKING)
                check(n >= 0)
                // A full track holds about 200 ms; waking every 20 ms keeps it fed without spinning the CPU.
                if (n == 0) delay(20) else {
                    if (bytesWritten == 0L && !held()) track.play()
                    if(PlaybackTap.samples!=null) recordingQueue.addLast(Block(bytesWritten,packet.copyOfRange(offset,offset+n)))
                    bytesWritten += n
                    offset += n
                }
                notifyPlayback()
            }
        }
        require(bytesWritten > 0 && tail.isEmpty())
        val frames = bytesWritten / frameBytes
        // A very short final clip may contain less than the normal start threshold.
        if (android.os.Build.VERSION.SDK_INT >= 31) track.setStartThresholdInFrames(minOf(track.startThresholdInFrames.toLong(), frames).toInt())
        val deadline = SystemClock.elapsedRealtime() + 2000 + (frames * 1000.0 / rate / speed).toLong()
        // The stretch filter needs trailing samples to release the end of the utterance.
        val tailFrames = if (speed==1f) 0 else rate * 160 / 1000
        val minFrames = if(android.os.Build.VERSION.SDK_INT < 31) track.bufferSizeInFrames else 0
        val padding = ByteArray(maxOf(tailFrames,minFrames) * frameBytes)
        var offset=0
        while ((track.playbackHeadPosition.toLong() and 0xffffffffL) < frames) {
            check(SystemClock.elapsedRealtime() < deadline) { "Playback head stalled at ${track.playbackHeadPosition} of $frames frames" }
            if (offset<padding.size) {
                val written=track.write(padding,offset,padding.size-offset,AudioTrack.WRITE_NON_BLOCKING)
                check(written>=0)
                offset+=written
            }
            notifyPlayback()
            delay(8)
        }
        notifyPlayback()
    } finally {
        capturePlayed()
        trackChanged(null)
        runCatching { track.pause(); track.flush() }
        track.release()
    }
}
