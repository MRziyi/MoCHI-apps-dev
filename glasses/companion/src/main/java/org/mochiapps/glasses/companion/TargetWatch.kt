package org.mochiapps.glasses.companion

import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.atan
import kotlin.math.roundToInt
import kotlin.math.tan

/** A normalized box in camera coordinates (0..1, left/top/right/bottom). */
internal data class CamBox(val l: Float, val t: Float, val r: Float, val b: Float) {
    val cx get() = (l + r) / 2
    val h get() = b - t
    val w get() = r - l
    fun json() = JSONArray().put(l.toDouble()).put(t.toDouble()).put(r.toDouble()).put(b.toDouble())
    fun shifted(dx: Float, dy: Float) = CamBox(l + dx, t + dy, r + dx, b + dy)
    fun iou(o: CamBox): Float {
        val ix = (minOf(r, o.r) - maxOf(l, o.l)).coerceAtLeast(0f)
        val iy = (minOf(b, o.b) - maxOf(t, o.t)).coerceAtLeast(0f)
        val i = ix * iy
        return i / (w * h + o.w * o.h - i + 1e-6f)
    }
    companion object {
        /** Gemini box_2d is [ymin, xmin, ymax, xmax] on a 0..1000 grid. */
        fun fromGemini(a: JSONArray?): CamBox? {
            if (a == null || a.length() != 4) return null
            val v = (0 until 4).map { (a.optDouble(it, -1.0) / 1000.0).toFloat() }
            if (v.any { it < 0f || it > 1.001f }) return null
            val box = CamBox(v[1], v[0], v[3], v[2])
            return box.takeIf { it.r > it.l && it.b > it.t }
        }
    }
}

internal data class SeenPerson(val box: CamBox, val badge: CamBox?, val badgeText: String, val distance: Double?) {
    /** The same person moved by dx, dy (normalized), e.g. after frame-to-frame tracking. */
    fun shifted(dx: Float, dy: Float) = copy(box = box.shifted(dx, dy), badge = badge?.shifted(dx, dy))
}

internal data class TargetFix(val person: SeenPerson, val meters: Double, val direction: String) {
    /** HUD line, for example "About 3 m ahead · front left". */
    val detail get() = "About ${TargetWatch.formatMeters(meters)} m " + if (direction == "straight ahead") "straight ahead" else "ahead · $direction"
    /** Spoken line, for example "three meters ahead, front left". */
    val spoken get() = TargetWatch.spokenMeters(meters) + if (direction == "straight ahead") " straight ahead" else " ahead, $direction"
}

/**
 * Finds a named attendee by their badge in one camera frame and estimates where they are.
 * Distance comes from the person's apparent height (an adult ~1.65 m tall) and the camera's field of
 * view. When the person is cut off by the frame, the model's own distance estimate is used instead.
 * Both are rough, so the result is rounded and phrased as "about".
 */
internal class TargetWatch(private val services: ModelServices) {
    suspend fun detect(jpeg: ByteArray, target: String): List<SeenPerson> = withContext(Dispatchers.IO) {
        val prompt = "This is one frame from a camera on a person's glasses at a conference. " +
            "Detect every person who is at least partly visible and any name badge or name tag worn by them. " +
            "The wearer is looking for \"$target\". Read badge text exactly as written, including handwriting; use an empty string if it is not legible. " +
            "Return JSON {\"people\":[{\"box_2d\":[ymin,xmin,ymax,xmax],\"badge_box_2d\":[ymin,xmin,ymax,xmax] or null,\"badge_text\":string,\"distance_m\":number}]} " +
            "with coordinates normalized to 0-1000 and distance_m your estimate of the person's distance from the camera in meters. Never identify anyone from their face."
        val body = JSONObject()
            .put("contents", JSONArray().put(JSONObject().put("parts", JSONArray()
                .put(JSONObject().put("inline_data", JSONObject().put("mime_type", "image/jpeg").put("data", Base64.encodeToString(jpeg, Base64.NO_WRAP))))
                .put(JSONObject().put("text", prompt)))))
            .put("generationConfig", JSONObject().put("responseMimeType", "application/json").put("temperature", 0))
        val reply = post(body)
        val text = reply.optJSONArray("candidates")?.optJSONObject(0)?.optJSONObject("content")?.optJSONArray("parts")
            ?.let { parts -> (0 until parts.length()).joinToString("") { parts.optJSONObject(it)?.optString("text").orEmpty() } }.orEmpty()
        parsePeople(text)
    }

    private fun post(body: JSONObject): JSONObject {
        val url = "https://generativelanguage.googleapis.com/v1beta/models/$MODEL:generateContent"
        val request = Request.Builder().url(url).header("x-goog-api-key", services.secret("gemini"))
            .post(body.toString().toRequestBody(EventServices.json)).build()
        EventServices.http.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            check(response.isSuccessful) { "Badge detection failed (HTTP ${response.code})." }
            return JSONObject(text)
        }
    }

    companion object {
        /** Fast enough (~2 s per frame) to re-anchor the tracker about once a second with a few requests in flight. */
        const val MODEL = "gemini-flash-lite-latest"
        /** Vertical field of view of the glasses camera in its upright 3:4 portrait frame. */
        const val VERTICAL_FOV_DEG = 70.0
        private const val PERSON_HEIGHT_M = 1.65

        fun parsePeople(text: String): List<SeenPerson> {
            val json = text.trim().removePrefix("```json").removePrefix("```").removeSuffix("```").trim()
            val list = runCatching { JSONObject(json).optJSONArray("people") }.getOrNull()
                ?: runCatching { JSONArray(json) }.getOrNull() ?: return emptyList()
            return (0 until list.length()).mapNotNull { i ->
                val p = list.optJSONObject(i) ?: return@mapNotNull null
                val box = CamBox.fromGemini(p.optJSONArray("box_2d")) ?: return@mapNotNull null
                SeenPerson(box, CamBox.fromGemini(p.optJSONArray("badge_box_2d")), p.optString("badge_text").trim(),
                    p.optDouble("distance_m").takeIf { !it.isNaN() && it in 0.3..30.0 })
            }
        }

        private fun letters(value: String) = java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFD)
            .replace(Regex("\\p{M}+"), "").lowercase().split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotBlank() }

        private fun close(a: String, b: String): Boolean {
            if (a == b) return true
            if (a.length < 4 || abs(a.length - b.length) > 1) return false
            // One edit is tolerated for handwriting, e.g. "Huang" read as "Huanq".
            val d = Array(a.length + 1) { IntArray(b.length + 1) }
            for (i in 0..a.length) d[i][0] = i
            for (j in 0..b.length) d[0][j] = j
            for (i in 1..a.length) for (j in 1..b.length)
                d[i][j] = minOf(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
            return d[a.length][b.length] <= 1
        }

        /** Every word of the target name appears on the badge. */
        fun matches(badge: String, target: String): Boolean {
            val words = letters(badge)
            val wanted = letters(target)
            return wanted.isNotEmpty() && wanted.all { w -> words.any { close(w, it) } }
        }

        fun locate(person: SeenPerson, aspect: Double = 16.0 / 9): TargetFix {
            val box = person.box
            val v = Math.toRadians(VERTICAL_FOV_DEG / 2)
            val h = tan(v) / aspect // horizontal half-extent for the frame's width
            val whole = box.t > 0.02f && box.b < 0.98f && box.h > 0.05f
            val geometric = PERSON_HEIGHT_M / (2 * tan(v) * box.h)
            val meters = if (whole) geometric else person.distance ?: geometric
            val angle = Math.toDegrees(atan((box.cx - 0.5) * 2 * h))
            val direction = when {
                abs(angle) < 7 -> "straight ahead"
                angle < -28 -> "to your left"
                angle > 28 -> "to your right"
                angle < 0 -> "front left"
                else -> "front right"
            }
            return TargetFix(person, meters.coerceIn(0.5, 15.0), direction)
        }

        fun formatMeters(m: Double): String = if (m < 2) ((m * 2).roundToInt() / 2.0).let { if (it % 1 == 0.0) it.toInt().toString() else it.toString() } else m.roundToInt().toString()

        fun spokenMeters(m: Double): String {
            val words = listOf("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen")
            if (m < 2) {
                val half = (m * 2).roundToInt()
                return when (half) { 1 -> "half a meter"; 2 -> "one meter"; 3 -> "one and a half meters"; else -> "two meters" }
            }
            return words[m.roundToInt().coerceIn(2, 15)] + " meters"
        }
    }
}

/** A small grayscale copy of a camera frame for frame-to-frame tracking. */
internal class Luma(val w: Int, val h: Int, val px: FloatArray) {
    companion object {
        const val WIDTH = 180
        fun of(jpeg: ByteArray): Luma? {
            val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
            android.graphics.BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, bounds)
            if (bounds.outWidth <= 0) return null
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= WIDTH) sample *= 2
            val decoded = android.graphics.BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size,
                android.graphics.BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
            val h = (decoded.height * WIDTH.toFloat() / decoded.width).roundToInt().coerceAtLeast(1)
            val small = if (decoded.width == WIDTH) decoded else android.graphics.Bitmap.createScaledBitmap(decoded, WIDTH, h, true)
            val argb = IntArray(WIDTH * h)
            small.getPixels(argb, 0, WIDTH, 0, 0, WIDTH, h)
            if (small !== decoded) small.recycle()
            decoded.recycle()
            return Luma(WIDTH, h, FloatArray(argb.size) { i ->
                val c = argb[i]; ((c shr 16 and 255) * 0.299f + (c shr 8 and 255) * 0.587f + (c and 255) * 0.114f)
            })
        }
    }
}

/**
 * Follows a detected person between detections. Detection takes about two seconds per frame, so its
 * boxes describe the past; template matching on the upper body carries each box forward frame by frame
 * (translation only; the next detection corrects size).
 */
internal object BoxTracker {
    /** Normalized (dx, dy) that best moves [box]'s upper-body patch from [prev] to [next]. */
    fun motion(prev: Luma, next: Luma, box: CamBox, radius: Int = 12): Pair<Float, Float> {
        if (prev.w != next.w || prev.h != next.h) return 0f to 0f
        val w = prev.w; val h = prev.h
        val l = ((box.l + box.w * .2f) * w).roundToInt().coerceIn(0, w)
        val r = ((box.r - box.w * .2f) * w).roundToInt().coerceIn(0, w)
        val t = ((box.t + box.h * .1f) * h).roundToInt().coerceIn(0, h)
        val b = ((box.t + box.h * .55f) * h).roundToInt().coerceIn(0, h)
        if (r - l < 8 || b - t < 8) return 0f to 0f
        val tw = r - l; val th = b - t
        var templateMean = 0f; var n = 0
        for (y in t until b step 2) for (x in l until r step 2) { templateMean += prev.px[y * w + x]; n++ }
        templateMean /= n
        var best = Float.MAX_VALUE; var bx = 0; var by = 0
        for (dy in -radius..radius) for (dx in -radius..radius) {
            val y0 = t + dy; val x0 = l + dx
            if (y0 < 0 || x0 < 0 || y0 + th > h || x0 + tw > w) continue
            var mean = 0f
            for (y in 0 until th step 2) for (x in 0 until tw step 2) mean += next.px[(y0 + y) * w + x0 + x]
            mean /= n
            var sad = 0f
            for (y in 0 until th step 2) {
                val row = (y0 + y) * w + x0; val trow = (t + y) * w + l
                for (x in 0 until tw step 2) sad += abs(next.px[row + x] - mean - (prev.px[trow + x] - templateMean))
                if (sad >= best) break
            }
            if (sad < best) { best = sad; bx = dx; by = dy }
        }
        return bx.toFloat() / w to by.toFloat() / h
    }
}
