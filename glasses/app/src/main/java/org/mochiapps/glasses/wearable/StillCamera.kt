package org.mochiapps.glasses.wearable

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.util.Log
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.lifecycle.LifecycleOwner
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class StillCamera(private val ctx: Context, private val owner: LifecycleOwner) {
    private val tag = "MoCHI-GlassesRead"
    private val exec = Executors.newSingleThreadExecutor()
    /** One frame from the back camera at ~1920x1440 (poster titles at arm's length), after auto exposure settles. */
    suspend fun grab(timeoutMs: Long = 5_000): Bitmap? {
        val done = CompletableDeferred<Bitmap?>()
        var provider: ProcessCameraProvider? = null
        var analysis: ImageAnalysis? = null
        val taken = AtomicBoolean(false)
        try {
            withContext(Dispatchers.Main) {
                val f = ProcessCameraProvider.getInstance(ctx)
                f.addListener({
                    if (done.isCompleted) return@addListener
                    try {
                        val p = f.get(); provider = p
                        val res = androidx.camera.core.resolutionselector.ResolutionSelector.Builder()
                            .setResolutionStrategy(androidx.camera.core.resolutionselector.ResolutionStrategy(android.util.Size(1920, 1440), androidx.camera.core.resolutionselector.ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                            .build()
                        val a = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).setResolutionSelector(res).build()
                        val start = System.currentTimeMillis()
                        var n = 0
                        a.setAnalyzer(exec) { img ->
                            try {
                                n += 1
                                // skip the first frames (dark / unfocused) unless the camera is slow
                                if ((n >= 6 || System.currentTimeMillis() - start > 1_500) && taken.compareAndSet(false, true)) {
                                    val raw = img.toBitmap(); val rot = img.imageInfo.rotationDegrees
                                    done.complete(if (rot != 0) Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, Matrix().apply { postRotate(rot.toFloat()) }, true) else raw)
                                }
                            } catch (e: Exception) { Log.w(tag, "frame failed: ${e.message}"); done.complete(null) } finally { img.close() }
                        }
                        analysis = a
                        p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, a)
                    } catch (e: Exception) { Log.w(tag, "camera failed: ${e.message}"); done.complete(null) }
                }, androidx.core.content.ContextCompat.getMainExecutor(ctx))
            }
            return withTimeoutOrNull(timeoutMs) { done.await() }
        } finally {
            done.cancel()
            withContext(kotlinx.coroutines.NonCancellable + Dispatchers.Main) {
                try { analysis?.let { provider?.unbind(it) } } catch (_: Exception) {}
            }
        }
    }

    /** JPEG for the server: long side at most 1600 px. */
    fun jpeg(bmp: Bitmap, maxSide: Int = 1600, quality: Int = 85): ByteArray {
        val s = maxSide.toFloat() / maxOf(bmp.width, bmp.height)
        val b = if (s < 1f) Bitmap.createScaledBitmap(bmp, (bmp.width * s).toInt(), (bmp.height * s).toInt(), true) else bmp
        return ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()
    }

    fun close() = exec.shutdown()
}
