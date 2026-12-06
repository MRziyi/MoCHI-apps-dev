package org.mochiapps.glasses.wearable

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import kotlinx.coroutines.CompletableDeferred
import org.json.JSONObject

/** Reads cards in display order. The glasses request the phone's voice only for new content. */
internal class HudReader(
    context: Context,
    private val fallback: SetupVoice,
    private val send: (JSONObject) -> Unit
) {
    private class Entry(val text: String, var receipt: Long?, val heading: String = "", speech: String = text) {
        val chunks = speechChunks(speech)
        val done = CompletableDeferred<Boolean>()
        var outcome: Boolean? = null
        var index = 0
        var retries = 0
        var fallingBack = false
        var started = false
    }

    private val queue = ArrayDeque<Entry>()
    private var visible: Entry? = null
    private var current: Entry? = null
    private var serial = 0L
    private var noticeVisible = false
    private val timer = Handler(Looper.getMainLooper())
    private val timeout = Runnable { finish(false) }
    private val player = IncomingSpeech(context, ::started, ::played)
    private val pcm = StreamedSpeech(::started, ::played)

    private fun started(id: Long) {
        if (id != serial) return
        val entry = current ?: return
        if (entry.started) return
        entry.started = true
        Log.i("MoCHI-GlassesReadback", "Started HUD speech $id")
        entry.receipt?.let { notify("playing", it, true) }
    }

    private fun played(id: Long, ok: Boolean) {
        if (id != serial) return
        val entry = current ?: return
        if (ok && ++entry.index < entry.chunks.size) {
            entry.retries = 0
            request(entry)
        } else finish(ok)
    }

    private fun notify(type: String, token: Long, ok: Boolean) =
        send(JSONObject().put("type", type).put("token", token).put("ok", ok))

    fun display(label: String, body: String, receipt: Long? = null, tip: String = "") {
        val heading = label.trim().trimEnd('.').takeUnless { it.equals("Guide", ignoreCase = true) }.orEmpty()
        val base = listOf(heading, body.trim()).filter { it.isNotEmpty() }.joinToString(". ")
        val text = listOf(base, tip).filter { it.isNotEmpty() }.joinToString("\n")
        if (text.isEmpty()) { receipt?.let { notify("finished", it, true) }; return }
        val previous = visible
        if (previous?.text == text) {
            if (receipt == null || previous.receipt == receipt) return
            // A session redraw and its playback receipt can arrive separately.
            if (previous.receipt == null) {
                previous.receipt = receipt
                val outcome = previous.outcome
                if (outcome != null) notify("finished", receipt, outcome)
                else if (previous.started) notify("playing", receipt, true)
                return
            }
        }
        // Only the currently displayed card owns narration. Late packets from the previous card are ignored.
        if(current!=null || queue.isNotEmpty()) cancel()
        val speech = when {
            tip.isNotBlank() && previous?.text == base && previous.outcome == true -> tip
            body.isNotBlank() && previous?.heading == heading && previous.started -> listOf(body.trim(),tip).filter { it.isNotBlank() }.joinToString(". ")
            else -> text
        }
        val entry = Entry(text, receipt, heading, speech)
        visible = entry
        queue.addLast(entry)
        pump()
    }

    val reading: Boolean get() = current != null
    val audible: Boolean get() = current?.started == true

    /** A feedback card waits for this utterance's own completion, even when the main card changes. */
    fun speakFeedback(text:String):CompletableDeferred<Boolean> {
        cancel()
        val entry=Entry(text,null)
        visible=entry
        queue.addLast(entry)
        pump()
        return entry.done
    }

    suspend fun awaitVisible() = visible?.done?.await() == true

    fun notice(text: String) {
        if (noticeVisible) return
        noticeVisible = true
        queue.addLast(Entry(text, null))
        pump()
    }

    fun clearNotice() { noticeVisible = false }
    fun noCard() { visible = null }

    private fun pump() {
        if (current != null) return
        val next = queue.removeFirstOrNull() ?: return
        current = next
        request(next)
    }

    private fun request(entry: Entry) {
        serial++
        timer.removeCallbacks(timeout)
        timer.postDelayed(timeout, 15000)
        send(JSONObject().put("type", "readHud").put("id", serial).put("text", entry.chunks[entry.index]))
    }

    fun receive(msg: JSONObject) {
        if (current == null || msg.optLong("token") != serial) return
        if (msg.optString("type") in setOf("pcmStart","pcmBlock","pcmEnd")) {
            timer.removeCallbacks(timeout)
            timer.postDelayed(timeout, if (msg.optString("type") == "pcmEnd") 240000L else 15000L)
            pcm.receive(msg)
            return
        }
        val type = when (msg.optString("type")) {
            "hudFailed" -> { finish(false); return }
            "hudStart" -> "clipStart"
            "hudData" -> "clipData"
            "hudEnd" -> "clipEnd"
            else -> return
        }
        timer.removeCallbacks(timeout)
        timer.postDelayed(timeout, if (type == "clipEnd") 240000L else 15000L)
        player.receive(msg.put("type", type))
    }

    private fun finish(ok: Boolean) {
        val entry = current ?: return
        timer.removeCallbacks(timeout)
        player.stop(); pcm.stop()
        if (!ok && !entry.fallingBack && !entry.started) {
            if (entry.retries++ == 0) {
                request(entry)
                return
            }
            entry.fallingBack = true
            serial++
            fallback.speak(listOf(entry.chunks.drop(entry.index).joinToString(" "))) { played ->
                if (current === entry) finish(played)
            }
            return
        }
        current = null
        entry.outcome = ok
        entry.receipt?.let { notify("finished", it, ok) }
        Log.i("MoCHI-GlassesReadback", "Finished HUD speech $serial ok=$ok")
        entry.done.complete(ok)
        pump()
    }

    fun cancel() {
        val entries = listOfNotNull(current) + queue.toList()
        current = null
        visible = null
        noticeVisible = false
        queue.clear()
        serial++
        fallback.stop()
        timer.removeCallbacks(timeout)
        player.stop(); pcm.stop()
        if (entries.isNotEmpty()) send(JSONObject().put("type", "cancelHudRead"))
        for (entry in entries) {
            entry.receipt?.let { notify("speechCanceled", it, false) }
            entry.done.complete(false)
        }
    }

    private companion object {
        const val CHUNK_LIMIT = 1800

        fun speechChunks(text: String): List<String> {
            val chunks = mutableListOf<String>()
            var rest = text
            while (rest.length > CHUNK_LIMIT) {
                val prefix = rest.take(CHUNK_LIMIT)
                val sentence = prefix.indexOfLast { it in ".!?\n" }
                val word = prefix.indexOfLast { it.isWhitespace() }
                val cut = when {
                    sentence >= CHUNK_LIMIT / 2 -> sentence + 1
                    word > 0 -> word + 1
                    prefix.last().isHighSurrogate() -> CHUNK_LIMIT - 1
                    else -> CHUNK_LIMIT
                }
                chunks.add(rest.take(cut).trimEnd())
                rest = rest.drop(cut).trimStart()
            }
            if (rest.isNotEmpty()) chunks.add(rest)
            return chunks
        }
    }
}
