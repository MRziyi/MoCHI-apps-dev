package org.mochiapps.glasses.companion

import android.media.MediaCodec
import android.media.MediaFormat
import android.view.Surface
import org.mochiapps.glasses.shared.VideoProtocol

/**
 * Milliseconds between sampled observation frames. A sampler slower than the 1 fps Live upload
 * adds up to a full interval of age to every frame the model sees.
 */
internal const val OBSERVATION_SAMPLE_MS = 300L

/** Feed on the Bluetooth reader thread. Never queue video frames on the UI thread. */
internal class LiveVideoPreviewRenderer(surface: Surface?, private val rotation: Int, hd:Boolean=false, private val capture:((android.graphics.Bitmap)->Unit)?=null, private val sampled: ((ByteArray,Long)->Unit)? = null) : AutoCloseable {
    private val decoder = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    @Volatile private var closed = false
    private var nextSample = 0L
    /** Milliseconds between sampled JPEG frames; shortened while a target is being tracked. */
    @Volatile var sampleInterval = OBSERVATION_SAMPLE_MS
    /** Encode the next decoded frame now, for a consumer that wants the newest view. */
    @Volatile var wanted = false
    private var sampledFrames = 0
    /** Sampled frames become JPEG off the Bluetooth reader thread, one at a time. */
    private val encoder = java.util.concurrent.Executors.newSingleThreadExecutor()
    @Volatile private var encoding = false
    private val output = MediaCodec.BufferInfo()
    private var rgbScratch=IntArray(0)
    private var bt709=false
    private var fullRange=false

    init {
        try {
            val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, if(hd) VideoProtocol.HD_WIDTH else VideoProtocol.WIDTH, if(hd) VideoProtocol.HD_HEIGHT else VideoProtocol.HEIGHT)
            if (surface!=null) format.setInteger(MediaFormat.KEY_ROTATION, rotation)
            else format.setInteger(MediaFormat.KEY_COLOR_FORMAT,android.media.MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
            format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, VideoProtocol.MAX_PACKET)
            // Without low latency, decoders may hold several frames before releasing the first.
            if (android.os.Build.VERSION.SDK_INT >= 30 && runCatching { decoder.codecInfo.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC)
                    .isFeatureSupported(android.media.MediaCodecInfo.CodecCapabilities.FEATURE_LowLatency) }.getOrDefault(false))
                format.setInteger(MediaFormat.KEY_LOW_LATENCY, 1)
            decoder.configure(format, surface, null, 0)
            decoder.start()
        } catch (e: Exception) { decoder.release(); throw e }
    }

    /**
     * Decoded frames are taken by their own thread the moment they are ready. Taken only when the
     * next packet arrived, each frame would wait a whole frame interval in the decoder.
     */
    private val drainer = Thread({
        try { while (!closed) drain() } catch (_: IllegalStateException) { } // Released while waiting.
    }, "GuideVideoDrain").apply { start() }

    /** Queues one packet; true once the decoder took it. */
    @Synchronized fun feed(bytes: ByteArray, pts: Long, flags: Int): Boolean {
        if (closed) return false
        val i = decoder.dequeueInputBuffer(30000)
        check(i >= 0) { "Decoder input stalled" }
        decoder.getInputBuffer(i)!!.apply { clear(); put(bytes) }
        decoder.queueInputBuffer(i, 0, bytes.size, pts, flags)
        return true
    }

    private fun drain() {
        while (!closed) {
            val i = decoder.dequeueOutputBuffer(output, 20000)
            if (i == MediaCodec.INFO_TRY_AGAIN_LATER) return
            if (i==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED && capture!=null) {
                val format=decoder.outputFormat
                bt709=format.getInteger(MediaFormat.KEY_COLOR_STANDARD,0)==MediaFormat.COLOR_STANDARD_BT709
                fullRange=format.getInteger(MediaFormat.KEY_COLOR_RANGE,0)==MediaFormat.COLOR_RANGE_FULL
            }
            if (i >= 0) {
                val draw = output.size > 0 && output.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0
                try {
                    val now=android.os.SystemClock.elapsedRealtime()
                    if(draw && capture!=null) {
                        decoder.getOutputImage(i)?.use { image ->
                            val count=image.cropRect.width()*image.cropRect.height()
                            if(rgbScratch.size<count) rgbScratch=IntArray(count)
                            capture.invoke(uprightBitmap(image,rotation,rgbScratch,bt709,fullRange))
                        }
                    } else if (draw && sampled!=null && (now>=nextSample || wanted) && !encoding) {
                        wanted=false
                        decoder.getOutputImage(i)?.use { image ->
                            // Only the plane copy happens here: the Bluetooth reader must get back to the link.
                            val planes=copyPlanes(image)
                            val pts=output.presentationTimeUs
                            encoding=true
                            encoder.execute {
                                try { if(!closed) sampled.invoke(jpegOf(planes,rotation),pts) }
                                catch(e:Exception) { android.util.Log.w("GuideVideo","Frame conversion failed",e) }
                                finally { encoding=false }
                            }
                            // Check startup exposure without waiting a full streaming interval.
                            nextSample=now+if(++sampledFrames<5) minOf(150L,sampleInterval) else sampleInterval
                        }
                    }
                } finally { decoder.releaseOutputBuffer(i, draw && sampled==null && capture==null) }
            }
        }
    }

    @Synchronized override fun close() {
        if (closed) return
        closed = true
        encoder.shutdown()
        // The drainer wakes within its 20 ms wait; release only once it no longer touches the codec.
        if (Thread.currentThread() !== drainer) drainer.join(200)
        decoder.release()
    }
}

/** Cropped decoder planes, tightly packed: Y is [w]×[h], U and V are half size in each direction. */
internal class YuvPlanes(val w: Int, val h: Int, val y: ByteArray, val u: ByteArray, val v: ByteArray)

// MediaCodec supplies separate Y/U/V planes with device-specific row and pixel strides.
// Rows are read in bulk: per-pixel ByteBuffer reads cost several times the whole conversion.
private fun copyPlanes(image: android.media.Image): YuvPlanes {
    val rect = image.cropRect
    val w = rect.width() and -2
    val h = rect.height() and -2
    val out = Array(3) { if (it == 0) ByteArray(w * h) else ByteArray(w / 2 * (h / 2)) }
    image.planes.forEachIndexed { channel, plane ->
        val sub = if (channel == 0) 1 else 2
        val width = w / sub; val height = h / sub
        val pixelStride = plane.pixelStride; val rowStride = plane.rowStride
        val src = plane.buffer.duplicate()
        val start = src.position() + (rect.top / sub) * rowStride + (rect.left / sub) * pixelStride
        val dst = out[channel]
        if (pixelStride == 1) {
            for (row in 0 until height) { src.position(start + row * rowStride); src.get(dst, row * width, width) }
        } else {
            val line = ByteArray((width - 1) * pixelStride + 1)
            for (row in 0 until height) {
                src.position(start + row * rowStride); src.get(line)
                val at = row * width
                for (x in 0 until width) dst[at + x] = line[x * pixelStride]
            }
        }
    }
    return YuvPlanes(w, h, out[0], out[1], out[2])
}

/** NV21 bytes turned upright by [rotation] (0, 90, 180 or 270 degrees clockwise), and the upright width. */
internal fun uprightNv21(p: YuvPlanes, rotation: Int): Pair<ByteArray, Int> {
    val w = p.w; val h = p.h
    val outWidth = if (rotation == 90 || rotation == 270) h else w
    val data = ByteArray(w * h * 3 / 2)
    // Each source row lands on a line of the output that starts at [start] and moves by [step] per pixel.
    // Chroma samples sit every [spacing] bytes from [base]. Plain index arithmetic keeps the loop free of boxing.
    fun place(src: ByteArray, width: Int, height: Int, base: Int, spacing: Int) {
        if (rotation == 0 && spacing == 1) { System.arraycopy(src, 0, data, base, width * height); return }
        var i = 0
        for (y in 0 until height) {
            val start: Int; val step: Int
            when (rotation) {
                90 -> { start = height - 1 - y; step = height }
                180 -> { start = (height - 1 - y) * width + width - 1; step = -1 }
                270 -> { start = (width - 1) * height + y; step = -height }
                else -> { start = y * width; step = 1 }
            }
            var dst = base + start * spacing
            val move = step * spacing
            for (x in 0 until width) { data[dst] = src[i++]; dst += move }
        }
    }
    place(p.y, w, h, 0, 1)
    // NV21 interleaves V then U after the luma plane.
    place(p.u, w / 2, h / 2, w * h + 1, 2)
    place(p.v, w / 2, h / 2, w * h, 2)
    return data to outWidth
}

private fun jpegOf(p: YuvPlanes, rotation: Int): ByteArray {
    val (data, outWidth) = uprightNv21(p, rotation)
    val outHeight = p.w * p.h / outWidth
    return java.io.ByteArrayOutputStream().use { out ->
        check(android.graphics.YuvImage(data, android.graphics.ImageFormat.NV21, outWidth, outHeight, null)
            .compressToJpeg(android.graphics.Rect(0, 0, outWidth, outHeight), 82, out))
        out.toByteArray()
    }
}

// Convert decoder planes directly into recording pixels, avoiding a lossy intermediate JPEG.
private fun uprightBitmap(image:android.media.Image,rotation:Int,pixels:IntArray,bt709:Boolean,full:Boolean):android.graphics.Bitmap {
    val crop=image.cropRect
    val w=crop.width() and -2
    val h=crop.height() and -2
    val width=if(rotation==90 || rotation==270) h else w
    val planes=image.planes
    val rows=Array(3){i->ByteArray((if(i==0) w-1 else w/2-1)*planes[i].pixelStride+1)}
    val buffers=Array(3){i->planes[i].buffer.duplicate()}
    val starts=IntArray(3){i->buffers[i].position()}
    fun readRow(i:Int,y:Int) {
        val p=planes[i]
        val div=if(i==0) 1 else 2
        val buf=buffers[i]
        buf.position(starts[i]+((crop.top+y)/div)*p.rowStride+crop.left/div*p.pixelStride)
        buf.get(rows[i])
    }
    val yScale=if(full) 256 else 298
    val yOffset=if(full) 0 else 16
    val rv=if(bt709) (if(full) 403 else 459) else (if(full) 359 else 409)
    val gu=if(bt709) (if(full) 48 else 55) else (if(full) 88 else 100)
    val gv=if(bt709) (if(full) 120 else 136) else (if(full) 183 else 208)
    val bu=if(bt709) (if(full) 475 else 541) else (if(full) 454 else 516)
    val ys=planes[0].pixelStride
    val us=planes[1].pixelStride
    val vs=planes[2].pixelStride
    for(y in 0 until h) {
        readRow(0,y)
        if(y%2==0){readRow(1,y);readRow(2,y)}
        var pos=when(rotation){90->h-1-y;180->w*h-1-y*w;270->(w-1)*h+y;else->y*w}
        val step=when(rotation){90->h;180->-1;270->-h;else->1}
        for(x in 0 until w) {
            val l=yScale*((rows[0][x*ys].toInt() and 255)-yOffset)
            val u=(rows[1][x/2*us].toInt() and 255)-128
            val v=(rows[2][x/2*vs].toInt() and 255)-128
            val r=((l+rv*v+128) shr 8).coerceIn(0,255)
            val g=((l-gu*u-gv*v+128) shr 8).coerceIn(0,255)
            val b=((l+bu*u+128) shr 8).coerceIn(0,255)
            pixels[pos]=0xff000000.toInt() or (r shl 16) or (g shl 8) or b
            pos+=step
        }
    }
    return android.graphics.Bitmap.createBitmap(width,w*h/width,android.graphics.Bitmap.Config.ARGB_8888).apply {
        setPixels(pixels,0,width,0,0,width,height)
    }
}
