package org.mochiapps.glasses.companion

import android.graphics.BitmapFactory
import android.graphics.Color
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

internal fun practiceReading(action: GlassAction, language: ReplyLanguage, retake: Boolean = false): JSONObject {
    val chinese = language == ReplyLanguage.Mandarin
    val body = when {
        retake -> if (chinese) "练习：画面太暗。请面向光线更好的区域，再确认重拍。" else "Practice: the view is dark. Face a better-lit part of the display and confirm to retake."
        action == GlassAction.Poster -> if (chinese) "示例：无障碍海报，会议中的音频，12 号海报。" else "Sample: Accessibility poster. Audio at conferences. Poster 12."
        action == GlassAction.Person -> if (chinese) "示例：左侧的胸牌写着 Mira Chen，MoCHI Lab。" else "Sample: the badge on the left reads Mira Chen, MoCHI Lab."
        action == GlassAction.Slide -> if (chinese) "示例：A 组完成率为 60%，B 组为 80%。" else "Sample: " + action.summary
        else -> if (chinese) "示例：讲台旁有一块投影屏幕。" else "Sample: " + action.summary
    }
    val title = if (action == GlassAction.Poster) "Accessibility poster" else action.title
    return JSONObject().put("title", title).put("text", body).put("retry", retake)
}

/** Let testers exercise the retake gesture with a covered camera, even offline. */
internal suspend fun darkPracticeFrame(jpeg: ByteArray): Boolean = withContext(Dispatchers.Default) {
    val options = BitmapFactory.Options().apply { inSampleSize = 32 }
    val image = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, options) ?: return@withContext false
    try {
        var total = 0
        for (y in 0 until image.height) for (x in 0 until image.width) {
            val pixel = image.getPixel(x, y)
            total += (3 * Color.red(pixel) + 6 * Color.green(pixel) + Color.blue(pixel)) / 10
        }
        total.toDouble() / image.width / image.height < 32
    } finally { image.recycle() }
}
