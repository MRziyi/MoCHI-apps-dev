package org.mochiapps.glasses.wearable

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.camera2.*
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.Handler
import android.os.Looper
import android.util.Size
import android.view.Surface
import org.mochiapps.glasses.shared.VideoProtocol as Profile
import kotlinx.coroutines.*
import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlin.coroutines.resumeWithException

/** Captures on demand for the authorized peer. Cancellation closes the camera, session and codec. */
@OptIn(ExperimentalCoroutinesApi::class)
internal class PreviewCamera(context: Context) {
    private val cameras = context.getSystemService(CameraManager::class.java)
    private val callbacks = Handler(Looper.getMainLooper())

    @SuppressLint("MissingPermission")
    private suspend fun open(id: String, lost: CompletableDeferred<Unit>): CameraDevice = suspendCancellableCoroutine { c ->
        cameras.openCamera(id, object : CameraDevice.StateCallback() {
            override fun onOpened(device: CameraDevice) { c.resume(device) { device.close() } }
            override fun onDisconnected(device: CameraDevice) = onError(device, ERROR_CAMERA_DEVICE)
            override fun onError(device: CameraDevice, error: Int) {
                device.close()
                lost.complete(Unit)
                if (c.isActive) c.resumeWithException(IOException("Camera unavailable ($error)"))
            }
        }, callbacks)
    }

    private suspend fun configure(camera: CameraDevice, surfaces: List<Surface>): CameraCaptureSession = suspendCancellableCoroutine { c ->
        camera.createCaptureSession(surfaces, object : CameraCaptureSession.StateCallback() {
            override fun onConfigured(session: CameraCaptureSession) { c.resume(session) { session.close() } }
            override fun onConfigureFailed(session: CameraCaptureSession) {
                session.close()
                if (c.isActive) c.resumeWithException(IOException("Camera could not configure the preview"))
            }
        }, callbacks)
    }

    fun supportsHd():Boolean=supports(Size(Profile.HD_WIDTH,Profile.HD_HEIGHT),Profile.FPS)

    fun supportsMaster():Boolean=supports(Size(1920,1080),30,master=true)

    private fun supports(size:Size,fps:Int,master:Boolean=false):Boolean=runCatching {
        val id=cameras.cameraIdList.first { cameras.getCameraCharacteristics(it)[CameraCharacteristics.LENS_FACING]==CameraCharacteristics.LENS_FACING_BACK }
        val sizes=cameras.getCameraCharacteristics(id)[CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP]?.getOutputSizes(if(master) android.graphics.SurfaceTexture::class.java else MediaCodec::class.java)
        sizes?.contains(size)==true && android.media.MediaCodecList(android.media.MediaCodecList.REGULAR_CODECS).codecInfos.any {
            it.isEncoder && it.supportedTypes.contains(MediaFormat.MIMETYPE_VIDEO_AVC) &&
                it.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC).videoCapabilities.areSizeAndRateSupported(if(master)size.height else size.width,if(master)size.width else size.height,fps.toDouble())
        }
    }.getOrDefault(false)

    suspend fun stream(hd:Boolean,master:()->OnboardSession?,send: suspend (Long, Int, ByteArray) -> Unit) = withContext(Dispatchers.IO) {
        val id = cameras.cameraIdList.firstOrNull {
            cameras.getCameraCharacteristics(it)[CameraCharacteristics.LENS_FACING] == CameraCharacteristics.LENS_FACING_BACK
        } ?: throw IOException("No back camera")
        val info = cameras.getCameraCharacteristics(id)
        val size = if(hd) Size(Profile.HD_WIDTH,Profile.HD_HEIGHT) else Size(Profile.WIDTH,Profile.HEIGHT)
        check(info[CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP]?.getOutputSizes(MediaCodec::class.java)?.contains(size) == true) {
            "Unsupported camera preview size"
        }
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, size.width, size.height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, if(hd) Profile.HD_BIT_RATE else Profile.BIT_RATE)
            setInteger(MediaFormat.KEY_FRAME_RATE, Profile.FPS)
            setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER,Profile.FPS.toFloat())
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
        }
        val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        var surface: Surface? = null
        try {
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            val input = codec.createInputSurface()
            surface = input
            codec.start()
            data class Packet(val pts:Long,val flags:Int,val bytes:ByteArray)
            val transport=kotlinx.coroutines.channels.Channel<Packet>(2)
            val sender=launch { for(p in transport) send(p.pts,p.flags,p.bytes) }
            var sync=false
            var headers:ByteArray?=null
            fun offer(pts:Long,flags:Int,bytes:ByteArray) {
                if(flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG!=0){headers=bytes;sync=true;return}
                val key=flags and MediaCodec.BUFFER_FLAG_KEY_FRAME!=0
                if(sync && !key)return
                if(sync) {
                    headers?.let {transport.trySend(Packet(0,MediaCodec.BUFFER_FLAG_CODEC_CONFIG,it))}
                    sync=false
                }
                if(!transport.trySend(Packet(pts,flags,bytes)).isSuccess) {
                    while(transport.tryReceive().isSuccess) Unit
                    sync=true
                    codec.setParameters(android.os.Bundle().apply {putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME,0)})
                }
            }
            try {
            val lost = CompletableDeferred<Unit>()
            withTimeout(6000) { open(id, lost) }.use { camera ->
                var session:CameraCaptureSession?=null
                var current:OnboardSession?=null
                try {
                    val buffer = MediaCodec.BufferInfo()
                    var configSent = false
                    while (currentCoroutineContext().isActive && !lost.isCompleted) {
                        val wanted=master()
                        if(session==null || current!==wanted) {
                            session?.close();session=null
                            current?.finish();current=wanted
                            val inputs=mutableListOf(input)
                            if(wanted!=null) inputs.add(wanted.attach())
                            session=withTimeout(6000){configure(camera,inputs)}
                            val request=camera.createCaptureRequest(CameraDevice.TEMPLATE_RECORD).apply {
                                inputs.forEach(::addTarget)
                                val fps=if(wanted!=null) 30 else Profile.FPS
                                info[CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES]?.filter {it.upper==fps}?.maxByOrNull {it.lower}?.let {set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE,it)}
                            }
                            session.setRepeatingRequest(request.build(),null,callbacks)
                        }
                        val index = codec.dequeueOutputBuffer(buffer, 50000)
                        if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                            val csd = ByteArrayOutputStream()
                            for (key in listOf("csd-0", "csd-1")) {
                                codec.outputFormat.getByteBuffer(key)?.let { csd.write(ByteArray(it.remaining()).also(it::get)) }
                            }
                            if (csd.size() > 0) { offer(0L, MediaCodec.BUFFER_FLAG_CODEC_CONFIG, csd.toByteArray()); configSent = true }
                        } else if (index >= 0) {
                            val bytes = try {
                                if (buffer.size == 0 || (configSent && buffer.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0)) null
                                else codec.getOutputBuffer(index)!!.let {
                                    it.position(buffer.offset); it.limit(buffer.offset + buffer.size)
                                    ByteArray(buffer.size).also(it::get)
                                }
                            } finally { codec.releaseOutputBuffer(index, false) }
                            if (bytes != null) offer(buffer.presentationTimeUs, buffer.flags, bytes)
                        }
                    }
                    if (lost.isCompleted) throw IOException("Camera disconnected")
                } finally {session?.close();current?.finish()}
            }
            } finally {transport.cancel();sender.cancel()}
        } finally { try { codec.release() } finally { surface?.release() } }
    }
}
