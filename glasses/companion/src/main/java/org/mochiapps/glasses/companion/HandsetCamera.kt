package org.mochiapps.glasses.companion

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.os.SystemClock
import android.util.Size
import android.view.WindowManager
import androidx.camera.core.*
import androidx.camera.core.resolutionselector.*
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import kotlinx.coroutines.*
import java.io.ByteArrayOutputStream
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** One camera owner per explicit phone-mode session. All leases are acquired/released on Main. */
internal class HandsetCamera(private val context: Context, private val owner: LifecycleOwner) : AutoCloseable {
    private val executor = Executors.newSingleThreadExecutor()
    private var provider: ProcessCameraProvider? = null
    private var analysis: ImageAnalysis? = null
    private var capture: ImageCapture? = null
    @Volatile private var lease = ""
    private val latest = AtomicReference<ObservationFrame?>()
    @Volatile private var conversionFailed=false
    private var lastSeen = 0L

    private suspend fun provider(): ProcessCameraProvider = suspendCancellableCoroutine { cont ->
        val future = ProcessCameraProvider.getInstance(context)
        future.addListener({
            if (cont.isActive) try { cont.resume(future.get()) } catch(e:Exception) { cont.resumeWithException(e) }
        }, ContextCompat.getMainExecutor(context))
    }
    @Suppress("DEPRECATION")
    suspend fun open(): String {
        check(lease.isEmpty()) { "Phone camera is busy." }
        val id = "phone-"+UUID.randomUUID()
        lease=id; conversionFailed=false; latest.set(null); lastSeen=SystemClock.elapsedRealtime()
        try {
            val p=provider(); provider=p
            check(lease==id)
            val size=Size(640,480)
            val rotation=context.getSystemService(WindowManager::class.java).defaultDisplay.rotation
            val a=ImageAnalysis.Builder().setTargetRotation(rotation).setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .setResolutionSelector(ResolutionSelector.Builder().setResolutionStrategy(ResolutionStrategy(size,
                    ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)).build()).build()
            analysis=a
            var next=0L
            var warm=0
            a.setAnalyzer(executor) { img ->
                try {
                    val now=SystemClock.elapsedRealtime()
                    if(lease==id && ++warm>=3 && now>=next) {
                        next=now+if(warm<12) 150L else OBSERVATION_SAMPLE_MS
                        val raw=img.toBitmap()
                        try {
                            val degrees=img.imageInfo.rotationDegrees
                            val upright=if(degrees==0) raw else Bitmap.createBitmap(raw,0,0,raw.width,raw.height,
                                Matrix().apply { postRotate(degrees.toFloat()) },true)
                            try {
                                val jpeg=ByteArrayOutputStream().use { out -> check(upright.compress(Bitmap.CompressFormat.JPEG,82,out));out.toByteArray() }
                                if(lease==id) latest.set(ObservationFrame(jpeg,now))
                            } finally { if(upright!==raw) upright.recycle() }
                        } finally { raw.recycle() }
                    }
                } catch(_:RuntimeException) { if(lease==id) conversionFailed=true } finally { img.close() }
            }
            p.bindToLifecycle(owner,CameraSelector.DEFAULT_BACK_CAMERA,a)
            check(withTimeoutOrNull(8000) { while(latest.get()==null && lease==id && !conversionFailed) delay(40); latest.get()!=null }==true) { "Phone camera did not deliver a frame. Try again." }
            return id
        } catch(e:Exception) { release(id); throw e }
    }
    fun next(id:String):ObservationFrame? {
        check(id==lease && id.isNotEmpty()) { "Camera was closed." }
        check(!conversionFailed) { "Could not read the phone camera frame." }
        val f=latest.getAndSet(null)
        if(f!=null) lastSeen=f.time
        check(SystemClock.elapsedRealtime()-lastSeen<10000) { "Phone camera stopped delivering frames." }
        return f?.takeIf { SystemClock.elapsedRealtime()-it.time<=1500 }
    }
    @Suppress("DEPRECATION")
    suspend fun photo(): ByteArray {
        check(lease.isEmpty()) { "Phone camera is busy." }
        val id = "photo-" + UUID.randomUUID()
        lease = id
        try {
            val cameraProvider = provider()
            check(lease == id) { "Phone camera was closed." }
            provider = cameraProvider
            val shot = ImageCapture.Builder()
                .setTargetRotation(context.getSystemService(WindowManager::class.java).defaultDisplay.rotation)
                .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
                .setResolutionSelector(ResolutionSelector.Builder()
                    .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY).build())
                .build()
            capture = shot
            val camera = cameraProvider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, shot)
            val center = SurfaceOrientedMeteringPointFactory(1f, 1f).createPoint(.5f, .5f, .3f)
            val meter = FocusMeteringAction.Builder(center, FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE)
                .setAutoCancelDuration(6, java.util.concurrent.TimeUnit.SECONDS).build()
            if (camera.cameraInfo.isFocusMeteringSupported(meter)) {
                val focus = camera.cameraControl.startFocusAndMetering(meter)
                withTimeoutOrNull(2500) {
                    suspendCancellableCoroutine<Unit> { ready ->
                        focus.addListener({ if (ready.isActive) ready.resume(Unit) }, ContextCompat.getMainExecutor(context))
                    }
                }
            }
            return withTimeoutOrNull(12000) {
                suspendCancellableCoroutine<ByteArray> { result ->
                    shot.takePicture(executor, object : ImageCapture.OnImageCapturedCallback() {
                        override fun onCaptureSuccess(image: ImageProxy) {
                            image.use {
                                if (!result.isActive) return
                                try { result.resume(uprightPhoto(it)) }
                                catch (e: Exception) { result.resumeWithException(e) }
                            }
                        }
                        override fun onError(error: ImageCaptureException) {
                            if (result.isActive) result.resumeWithException(error)
                        }
                    })
                }
            } ?: error("Phone camera did not finish the photo. Try again.")
        } finally { release(id) }
    }

    private fun uprightPhoto(image: ImageProxy): ByteArray {
        val buffer = image.planes[0].buffer
        val jpeg = ByteArray(buffer.remaining()).also { buffer.get(it) }
        val degrees = image.imageInfo.rotationDegrees
        if (degrees == 0) return jpeg
        val raw = requireNotNull(BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size))
        try {
            val upright = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height,
                Matrix().apply { postRotate(degrees.toFloat()) }, true)
            try {
                return ByteArrayOutputStream().use {
                    check(upright.compress(Bitmap.CompressFormat.JPEG, 95, it))
                    it.toByteArray()
                }
            } finally { if (upright !== raw) upright.recycle() }
        } finally { raw.recycle() }
    }
    fun release(id:String) {
        if(id!=lease || id.isEmpty()) return
        capture?.let { provider?.unbind(it) }; capture=null
        lease="";analysis?.let { it.clearAnalyzer();provider?.unbind(it) };analysis=null;latest.set(null)
    }
    override fun close() { release(lease); executor.shutdown() }
}


/** Decode only enough pixels for the destination, including high-resolution stills. */
internal fun sampledPhoto(jpeg:ByteArray, maxEdge:Int): Bitmap? {
    val options=BitmapFactory.Options().apply { inJustDecodeBounds=true }
    BitmapFactory.decodeByteArray(jpeg,0,jpeg.size,options)
    val edge=maxOf(options.outWidth,options.outHeight)
    if(edge<=0) return null
    var sample=1
    while(edge / (sample*2) >= maxEdge) sample*=2
    options.inSampleSize=sample
    options.inJustDecodeBounds=false
    return BitmapFactory.decodeByteArray(jpeg,0,jpeg.size,options)
}
