package org.mochiapps.glasses.wearable

import org.mochiapps.glasses.shared.playSpeechPcm
import android.media.AudioTrack
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import org.json.JSONObject

/** Play PCM as it arrives and acknowledge the last frame only when the speaker has consumed it. */
internal class StreamedSpeech(
    private val started: (Long) -> Unit,
    private val finished: (Long, Boolean) -> Unit
) {
    private class Stream(val id: Long, val rate: Int, val channels: Int, val speed:Float,val bufferMs:Int) {
        val packets = Channel<ByteArray>(Channel.UNLIMITED)
        var received = 0
        var job: Job? = null
        @Volatile var track: AudioTrack? = null
    }
    private var active: Stream? = null
    val playing get() = active!=null
    /**
     * Pauses the reply where it is, including one that starts while held; releasing plays on from
     * there. Undoes nothing that was said: for a moment when the wearer may be starting to talk.
     */
    @Volatile var held = false
        set(value) {
            field = value
            active?.track?.let { t -> runCatching { if (value) t.pause() else if (t.playState != AudioTrack.PLAYSTATE_PLAYING) t.play() } }
        }
    fun playbackPosition(): Int? = active?.track?.let { runCatching { it.playbackHeadPosition }.getOrNull() }

    fun receive(msg: JSONObject, bufferMs:Int=40) {
        val id = msg.getLong("token")
        try {
            when (msg.getString("type")) {
                "pcmStart" -> {
                    stop()
                    val s = Stream(id, msg.getInt("rate"), msg.getInt("channels"),msg.optDouble("speed",1.0).toFloat().coerceIn(.75f,2f),bufferMs)
                    require(s.rate in 8000..48000 && s.channels in 1..2)
                    active = s
                    s.job = CoroutineScope(Dispatchers.Main.immediate).launch {
                        val ok = try {
                            playSpeechPcm(s.packets,s.rate,s.channels,s.speed,s.bufferMs,held={ held },trackChanged={ s.track=it }) {
                                if(active===s) started(s.id)
                            }
                            true
                        }
                        catch (e: CancellationException) { throw e } catch (e: Exception) {
                            android.util.Log.w("MoCHI-GlassesAudio","Stream playback failed at ${s.speed}x",e)
                            false
                        }
                        if (active === s) { active = null; s.packets.cancel(); finished(id, ok) }
                    }
                }
                "pcmBlock" -> active?.takeIf { it.id == id }?.let { s ->
                    val bytes = msg.get("bytes") as ByteArray
                    s.received += bytes.size
                    require(bytes.size in 1..8192 && s.received <= 6*1024*1024)
                    check(s.packets.trySend(bytes).isSuccess)
                }
                "pcmEnd" -> active?.takeIf { it.id == id }?.packets?.close()
            }
        } catch (_: Exception) { stop(); finished(id, false) }
    }

    fun stop() {
        val stream = active ?: return
        active = null
        stream.track?.let { runCatching { it.pause();it.flush() } }
        stream.packets.cancel()
        stream.job?.cancel()
    }
}
