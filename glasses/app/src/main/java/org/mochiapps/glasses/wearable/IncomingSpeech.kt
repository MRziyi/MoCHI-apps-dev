package org.mochiapps.glasses.wearable

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.util.Base64
import android.util.Log
import java.io.File
import java.io.FileOutputStream
import org.json.JSONObject

/** One bounded, transient WAV from the paired phone. Stop/disconnect discards partial audio. */
internal class IncomingSpeech(private val context: Context, private val started: (Long) -> Unit, private val finished: (Long, Boolean) -> Unit) {
    private var token: Long? = null
    private var rate = 1f
    private var expected = 0L
    private var clip: File? = null
    private var output: FileOutputStream? = null
    private val recording=ClipAudioTap()
    private var player: MediaPlayer? = null
    val playing: Boolean get() = player != null

    fun receive(j: JSONObject) {
        val id = j.getLong("token")
        try {
            when (j.getString("type")) {
                "clipStart" -> {
                    stop()
                    token = id
                    expected = j.getLong("size")
                    rate=j.optDouble("rate",1.0).toFloat().coerceIn(.75f,2f)
                    require(expected in 1..6L*1024*1024)
                    clip = File.createTempFile("reply-", ".wav", context.cacheDir)
                    output = FileOutputStream(clip!!)
                }
                "clipData" -> if (token == id) {
                    val bytes = Base64.decode(j.getString("data"), Base64.NO_WRAP)
                    val stream = checkNotNull(output)
                    require(stream.channel.position() + bytes.size <= expected)
                    stream.write(bytes)
                }
                "clipEnd" -> if (token == id) {
                    output?.close(); output = null
                    val file = checkNotNull(clip)
                    check(file.length() == expected)
                    val mp = MediaPlayer()
                    player = mp
                    mp.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    mp.setDataSource(file.path)
                    mp.setOnPreparedListener { if (player === it) runCatching {
                        if(rate!=1f) it.playbackParams=it.playbackParams.setSpeed(rate)
                        it.start();recording.play(it,rate){ ex -> ex.setDataSource(file.path) }; started(id)
                    }.onFailure { complete(id,false) } }
                    mp.setOnCompletionListener { if (player === it) complete(id, true) }
                    mp.setOnErrorListener { p, _, _ -> if (player === p) complete(id, false); true }
                    mp.prepareAsync()
                }
            }
        } catch (_: Exception) { complete(id, false) }
    }

    private fun complete(id: Long, ok: Boolean) {
        Log.i("GuideSpeech", "Phone speech playback complete=$ok")
        stop(); finished(id, ok)
    }
    fun stop() {
        recording.stop()
        token = null
        player?.release(); player = null
        output?.close(); output = null
        clip?.delete(); clip = null
    }
}
