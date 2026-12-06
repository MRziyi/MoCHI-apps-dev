package org.mochiapps.glasses.companion

import android.content.Context
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import java.io.File
import org.mochiapps.glasses.shared.VoiceCapture

internal class OfflineVoice(private val ctx: Context) {
    private val lock = Mutex()
    private var model: Model? = null
    private suspend fun prepare(): Model = lock.withLock {
        model ?: withContext(Dispatchers.IO) {
            val name = "vosk-model-small-en-us-0.15"
            val dir = File(ctx.noBackupFilesDir, name)
            val stamp = File(dir,"installed")
            if (!stamp.exists()) {
                fun copy(path: String, target: File) {
                    val children = ctx.assets.list(path).orEmpty()
                    if (children.isEmpty()) ctx.assets.open(path).use { src -> target.outputStream().use { src.copyTo(it) } }
                    else { target.mkdirs(); children.forEach { copy("$path/$it", File(target,it)) } }
                }
                copy(name, dir); stamp.writeText("0.15")
            }
            Model(dir.absolutePath)
        }.also { model = it }
    }
    suspend fun transcribe(pcm: ByteArray, practicePhrases: List<String> = emptyList()): String {
        if (pcm.size < 3200) return ""
        val english = prepare()
        return withContext(Dispatchers.Default) {
            val decoder = if (practicePhrases.isEmpty()) Recognizer(english,VoiceCapture.RATE.toFloat())
                else Recognizer(english,VoiceCapture.RATE.toFloat(),org.json.JSONArray(practicePhrases+"[unk]").toString())
            decoder.use { rec ->
                val words = mutableListOf<String>()
                var offset=0
                while (offset < pcm.size) {
                    ensureActive()
                    val end = minOf(offset+8000, pcm.size)
                    val chunk = pcm.copyOfRange(offset,end)
                    if (rec.acceptWaveForm(chunk, chunk.size)) words += JSONObject(rec.result).optString("text")
                    offset=end
                }
                words += JSONObject(rec.finalResult).optString("text")
                words.filter { it.isNotBlank() }.joinToString(" ")
            }
        }
    }
}
