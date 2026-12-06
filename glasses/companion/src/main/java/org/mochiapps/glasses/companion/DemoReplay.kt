package org.mochiapps.glasses.companion

import android.os.SystemClock
import java.io.File
import java.io.RandomAccessFile

/**
 * Debuggable builds only. Replays a prepared first-person image sequence in place of the glasses
 * camera pixels, so a scripted demo run can be repeated end to end. Everything else
 * (glasses link, HUD, voice turns, models and tools) runs exactly as in normal use.
 *
 * Layout: <dir>/0001.jpg … (live frames, e.g. 960×1280) and optionally <dir>/hi/0001.jpg … (stills).
 */
internal object DemoReplay {
    @Volatile private var frames: List<File> = emptyList()
    @Volatile private var stills: List<File> = emptyList()
    @Volatile private var fps = 5.0
    @Volatile private var startedAt = 0L

    fun start(dir: File, rate: Double) {
        val list = dir.listFiles { f -> f.isFile && f.name.endsWith(".jpg") }.orEmpty().sortedBy { it.name }
        check(list.isNotEmpty()) { "No frames in ${dir.path}" }
        frames = list
        stills = File(dir, "hi").listFiles { f -> f.isFile && f.name.endsWith(".jpg") }.orEmpty().sortedBy { it.name }
        fps = rate.coerceIn(.5, 60.0)
        startedAt = SystemClock.elapsedRealtime()
        android.util.Log.i("MoCHI-Demo", "Replay scene ${dir.name}: ${list.size} frames at $fps fps, ${stills.size} stills")
    }

    fun stop() { frames = emptyList(); stills = emptyList() }

    private fun index(size: Int) = ((SystemClock.elapsedRealtime() - startedAt) * fps / 1000.0).toInt().coerceIn(0, size - 1)

    /** The live frame at the current replay time, or null when replay is off. */
    fun live(): ByteArray? = frames.takeIf { it.isNotEmpty() }?.let { it[index(it.size)].readBytes() }

    /** A high-resolution still for single captures (look). */
    fun still(): ByteArray? {
        val hi = stills
        if (hi.isNotEmpty()) {
            val f = frames
            val i = if (f.isEmpty()) 0 else (index(f.size).toLong() * hi.size / f.size).toInt().coerceIn(0, hi.size - 1)
            return hi[i].readBytes()
        }
        return live()
    }

    // Audio tap: everything the phone sends for playback (Guide, visual assistant, announcements),
    // laid out sequentially in time as the glasses play it at 1.0× speed.
    private var tap: RandomAccessFile? = null
    private var tapStarted = 0L
    private var cursor = 0L // samples written at 24 kHz
    private var tapFile: File? = null

    @Synchronized fun startAudio(file: File) {
        stopAudio()
        file.parentFile?.mkdirs()
        tap = RandomAccessFile(file, "rw").apply { setLength(0); write(ByteArray(44)) }
        tapFile = file
        tapStarted = SystemClock.elapsedRealtime(); cursor = 0
        android.util.Log.i("MoCHI-Demo", "Audio tap started ${file.path}")
    }

    @Synchronized fun audio(rate: Int, pcm: ByteArray) {
        val out = tap ?: return
        if (rate != 24000) return
        val now = (SystemClock.elapsedRealtime() - tapStarted) * 24L
        if (now > cursor) { out.write(ByteArray(((now - cursor) * 2).toInt())); cursor = now }
        out.write(pcm); cursor += pcm.size / 2
    }

    @Synchronized fun stopAudio() {
        val out = tap ?: return
        val now = (SystemClock.elapsedRealtime() - tapStarted) * 24L
        if (now > cursor) { out.write(ByteArray(((now - cursor) * 2).toInt())); cursor = now }
        val data = (out.length() - 44).toInt()
        out.seek(0)
        val h = java.nio.ByteBuffer.allocate(44).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        h.put("RIFF".toByteArray()).putInt(36 + data).put("WAVE".toByteArray()).put("fmt ".toByteArray())
            .putInt(16).putShort(1).putShort(1).putInt(24000).putInt(48000).putShort(2).putShort(16)
            .put("data".toByteArray()).putInt(data)
        out.write(h.array()); out.close(); tap = null
        android.util.Log.i("MoCHI-Demo", "Audio tap saved ${tapFile?.path}")
    }
}
