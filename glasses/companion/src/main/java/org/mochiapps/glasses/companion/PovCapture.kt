package org.mochiapps.glasses.companion

import android.content.ContentValues
import android.content.Context
import android.graphics.*
import android.provider.MediaStore
import android.view.Surface
import androidx.compose.runtime.*
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import java.util.UUID
import java.io.File
import org.json.JSONObject
import android.os.SystemClock
import android.media.*

/** A second phone decoder taps the existing AVC packets. It never consumes the assistant's frame queue. */
internal class PovCapture(private val context:Context, private val cameraFinished:(String)->Unit={}, private val send:(JSONObject)->Unit) {
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.Main.immediate)
    var videoActive by mutableStateOf(false); private set
    var saving by mutableStateOf(false); private set
    var takingPhoto by mutableStateOf(false); private set
    var status by mutableStateOf(""); private set
    private val prefs=context.getSharedPreferences("pov_capture",Context.MODE_PRIVATE)
    var camera by mutableStateOf(prefs.getBoolean("camera",true));private set
    var hud by mutableStateOf(prefs.getBoolean("hud",true));private set
    var mic by mutableStateOf(prefs.getBoolean("mic",true));private set
    var output by mutableStateOf(prefs.getBoolean("output",true));private set
    fun option(key:String,value:Boolean) {
        if(videoActive || saving || takingPhoto) return
        when(key) { "camera"->camera=value;"hud"->hud=value;"mic"->mic=value;"output"->output=value;else->return }
        prefs.edit().putBoolean(key,value).apply()
    }
    private class Audio(val id:String,val files:Map<String,File>) {
        var started=0L
        val done=CompletableDeferred<Unit>()
    }
    @Volatile private var pendingAudio:Audio?=null
    fun audioMessage(j:JSONObject) {
        val audio=pendingAudio?.takeIf { it.id==j.optString("token") } ?: return
        if(audio.done.isCompleted)return
        try {
            when(j.getString("type")) {
                "povAudioReady" -> audio.started=SystemClock.elapsedRealtime()
                "povAudioChunk" -> audio.files.getValue(j.getString("track")).appendBytes(j.get("bytes") as ByteArray)
                "povAudioDone" -> {
                    check(j.optString("error").isEmpty()) { j.optString("error") }
                    check(audio.files.values.all {it.length()>0}) { "Missing glasses audio" }
                    audio.done.complete(Unit)
                }
            }
        } catch(e:Exception) {audio.done.completeExceptionally(e)}
    }
    private var token=""
    @Volatile private var layer:Bitmap?=null
    private var firstLayer=CompletableDeferred<Unit>()
    private data class Packet(val time:Long,val flags:Int,val bytes:ByteArray,val config:ByteArray?,val generation:Int,val hd:Boolean)
    private class Capture(val video:Boolean,val camera:Boolean) {
        val queue=Channel<Packet>(12)
        @Volatile var audioStarted=false
        var generation=0
        @Volatile var stream=""
        @Volatile var photo:CompletableDeferred<Bitmap>?=null
    }
    @Volatile private var capture:Capture?=null
    @Volatile private var configId=""
    @Volatile private var config:ByteArray?=null
    private var photoJob:Job?=null

    fun overlay(id:String,bytes:ByteArray) {
        if(token.isEmpty() || token!=id) return
        layer=if(bytes.isEmpty()) null else BitmapFactory.decodeByteArray(bytes,0,bytes.size)
        firstLayer.complete(Unit)
    }
    private fun subscribe() {
        if(token.isNotEmpty()) return
        firstLayer=CompletableDeferred()
        token=UUID.randomUUID().toString()
        if(hud) send(JSONObject().put("type","povHud").put("token",token)) else firstLayer.complete(Unit)
    }
    private fun release() {
        if(capture!=null || takingPhoto) return
        token="";layer=null;send(JSONObject().put("type","povHud").put("token",""))
    }
    fun packet(id:String,time:Long,flags:Int,bytes:ByteArray,hd:Boolean) {
        if(id!=configId) { config=null;configId=id }
        if(flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG!=0) { config=bytes;return }
        val c=capture ?: return
        if(!c.camera) return
        if(c.stream.isEmpty()) c.stream=id
        if(c.stream!=id) return
        if(c.video && !c.audioStarted) {
            c.audioStarted=true
            scope.launch { startAudio(c) }
        }
        if(!c.queue.trySend(Packet(time,flags,bytes,config,c.generation,hd)).isSuccess) c.generation++
    }
    private fun startAudio(c:Capture) {
        if(capture!==c || !mic && !output) return
        val files=listOfNotNull("mic".takeIf { mic },"output".takeIf { output }).associateWith {
            File.createTempFile("pov-audio-", ".m4a",context.cacheDir)
        }
        pendingAudio=Audio(token,files)
        send(JSONObject().put("type","povAudioStart").put("token",token).put("mic",mic).put("output",output))
    }
    fun streamEnded(id:String) {
        val c=capture ?: return
        if(c.camera && id.isNotEmpty() && c.stream==id) stop()
    }
    fun disconnected() { cancelImport();if(masterToken.isNotEmpty()){masterToken="";masterStream="";videoActive=false;saving=false;status="Disconnected. Check Movies/MoCHI-Glasses on the glasses."};pendingAudio?.done?.completeExceptionally(IllegalStateException("Glasses disconnected during audio capture"));photoJob?.cancel();stop();config=null;configId="" }

    fun unavailable(message:String) {status=message}
    var importing by mutableStateOf(false);private set
    private var importToken=""
    private var importTarget:android.net.Uri?=null
    private var importOutput:java.io.OutputStream?=null
    private var importSize=0L
    private var imported=0L
    fun importMaster() {
        if(videoActive || saving || takingPhoto || importing)return
        importToken=UUID.randomUUID().toString();importing=true;status="Opening recording on glasses…"
        send(JSONObject().put("type","importMaster").put("token",importToken))
    }
    fun cancelImport() {
        if(!importing)return
        send(JSONObject().put("type","cancelMasterImport").put("token",importToken))
        closeImport(false);status="Import canceled."
    }
    private fun closeImport(complete:Boolean) {
        try {
            importOutput?.close()
            importTarget?.let { uri ->
                if(complete) context.contentResolver.update(uri,ContentValues().apply {put(MediaStore.MediaColumns.IS_PENDING,0)},null,null)
                else context.contentResolver.delete(uri,null,null)
            }
        } finally { importOutput=null;importTarget=null;importToken="";importing=false;imported=0 }
    }
    fun importMessage(j:JSONObject) {
        if(!importing || importToken!=j.optString("token"))return
        try {
            when(j.getString("type")) {
                "masterBegin" -> {
                    importSize=j.getLong("size");check(importSize>0 && importTarget==null)
                    importTarget=context.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI,mediaValues(true))
                    importOutput=context.contentResolver.openOutputStream(requireNotNull(importTarget))!!.buffered()
                }
                "masterChunk" -> {
                    val bytes=j.get("bytes") as ByteArray
                    check(imported+bytes.size<=importSize)
                    checkNotNull(importOutput).write(bytes);imported+=bytes.size
                    status="Importing "+(imported*100/importSize)+"%"
                }
                "masterEnd" -> {
                    check(!j.has("error")){j.optString("error")}
                    check(importSize>0 && imported==importSize)
                    closeImport(true);status="Imported to Movies/MoCHI-Glasses on phone."
                }
            }
        } catch(e:Exception){cancelImport();status=e.message ?: "Import failed."}
    }
    private var masterToken=""
    private var masterStream=""
    fun recordOnboard(stream:String) {
        masterToken=UUID.randomUUID().toString();masterStream=stream;videoActive=true;status="Starting glasses recorder…"
        send(JSONObject().put("type","onboardStart").put("token",masterToken).put("hud",hud).put("mic",mic).put("output",output))
    }
    fun onboardStatus(msg:JSONObject) {
        if(msg.optString("token")!=masterToken) return
        status=msg.optString("text")
        if(msg.optBoolean("done")) {
            videoActive=false;saving=false;masterToken=""
            send(JSONObject().put("type","povCameraLease").put("text","off"))
            cameraFinished(masterStream);masterStream=""
        }
    }
    fun record(id:String,rotation:Int) {
        if(videoActive || saving || takingPhoto) return
        videoActive=true
        status="Starting recording…"
        begin(true,id,rotation)
    }
    fun stop() {
        if(masterToken.isNotEmpty()) {
            if(!saving) send(JSONObject().put("type","onboardStop").put("token",masterToken))
            videoActive=false;saving=true;status="Saving on glasses…"
            return
        }
        val c=capture ?: return
        capture=null
        if(c.video && c.camera) send(JSONObject().put("type","povCameraLease").put("text","off"))
        if(c.video) pendingAudio?.let { send(JSONObject().put("type","povAudioStop").put("token",it.id)) }
        saving=c.video
        if(c.video) status="Saving recording…"
        videoActive=false
        c.queue.close()
        c.photo?.cancel()
        release()
    }
    fun photograph(id:String,rotation:Int,recent:ByteArray?=null,preview:(suspend ()->Bitmap)?=null,still:suspend ()->ByteArray) {
        if(takingPhoto || saving) return
        takingPhoto=true
        status=""
        subscribe()
        val waiter=CompletableDeferred<Bitmap>()
        val c=if(camera && id.isNotEmpty() && recent==null && preview==null) capture ?: begin(false,id,rotation) else null
        c?.photo=waiter
        photoJob=scope.launch {
            try {
                val pixels=if(camera && c==null) async {
                    preview?.invoke() ?: run {
                        val jpeg=recent ?: still()
                        withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(jpeg,0,jpeg.size,BitmapFactory.Options().apply { inMutable=true }) ?: error("Invalid frame") }
                    }
                } else null
                withTimeout(6000) { firstLayer.await() }
                val picture=if(!camera) canvasFrame(null,layer) else if(c==null) {
                    canvasFrame(requireNotNull(pixels).await(),layer)
                } else withTimeout(8000) { waiter.await() }
                withContext(Dispatchers.IO) { savePhoto(picture) }
                status="Screenshot saved to Pictures/MoCHI-Glasses."
            } catch(e:Exception) { status="Screenshot unavailable. "+(e.message ?: "Try again.") }
            finally {
                c?.photo=null
                if(c!=null && !c.video && capture===c) {capture=null;c.queue.close()}
                takingPhoto=false;release()
            }
        }
    }
    private fun begin(video:Boolean,id:String,rotation:Int):Capture {
        subscribe()
        val c=Capture(video,camera)
        c.stream=id
        capture=c
        val initial=firstLayer
        scope.launch {
            try {
                if(video && !c.camera) startAudio(c)
                var count=0
                var partial=false
                withTimeout(6000) { initial.await() }
                withContext(Dispatchers.Default) {
                    var decoder:LiveVideoPreviewRenderer?=null
                    var generation=-1
                    var movie:Movie?=null
                    val start=SystemClock.elapsedRealtime()
                    var clean=false
                    try {
                        if(!c.camera) {
                            scope.launch { if(capture===c)status="Recording." }
                            while(capture===c) {
                                if(hud) {
                                    val bitmap=canvasFrame(null,layer)
                                    val writer=movie ?: Movie(context,bitmap.width,bitmap.height).also {movie=it}
                                    writer.frame(bitmap)
                                }
                                count++
                                delay(100)
                            }
                        }
                        for(packet in c.queue) {
                            if(packet.generation!=generation) { decoder?.close();decoder=null;generation=packet.generation }
                            if(decoder==null) {
                                if(packet.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME==0 || packet.config==null) continue
                                decoder=LiveVideoPreviewRenderer(null,rotation,hd=packet.hd,capture={ frame ->
                                    val bitmap=canvasFrame(frame,layer)
                                    c.photo?.complete(bitmap)
                                    if(video) {
                                        val writer=movie ?: Movie(context,bitmap.width,bitmap.height).also {movie=it}
                                        writer.frame(bitmap)
                                        if(count++==0) scope.launch { if(capture===c) status="Recording." }
                                    }
                                })
                                decoder.feed(packet.config,0,MediaCodec.BUFFER_FLAG_CODEC_CONFIG)
                            }
                            decoder.feed(packet.bytes,packet.time,packet.flags)
                        }
                        clean=true
                    } finally {
                        try { decoder?.close() } finally {
                            val writer=movie
                            try {
                                writer?.finish()
                                if(clean && video && count>0) {
                                    val audio=pendingAudio
                                    val length=(SystemClock.elapsedRealtime()-start)*1000
                                    val selected=try {
                                        if(audio!=null) withTimeout(300000) { audio.done.await() }
                                        audio
                                    } catch(e:Exception) {
                                        if(writer==null) throw e
                                        partial=true
                                        null
                                    }
                                    org.mochiapps.glasses.shared.CaptureMux.publish(context,writer?.file,writer?.start ?: start,length,selected?.files.orEmpty(),selected?.started ?: start)
                                }
                            } finally { writer?.file?.delete() }

                        }
                    }
                }
                if(video) status=if(partial) "Video saved without sound: glasses audio transfer failed." else if(count>0) { if(!camera && !hud) "Audio saved to Music/MoCHI-Glasses." else "Recording saved to Movies/MoCHI-Glasses." } else "Recording ended before a frame arrived."
            } catch(e:Exception) { status="Capture failed. "+(e.message ?: "Try again.");c.photo?.completeExceptionally(e) }
            finally {
                if(capture===c) {
                    if(c.video) send(JSONObject().put("type","povAudioStop").put("token",token))
                    capture=null;videoActive=false
                }
                if(c.video) { pendingAudio?.files?.values?.forEach { it.delete() };pendingAudio=null }
                c.queue.cancel();if(video) saving=false;release()
                if(c.camera) cameraFinished(c.stream)
            }
        }
        return c
    }
    private fun canvasFrame(cameraFrame:Bitmap?,hud:Bitmap?):Bitmap {
        val frame=cameraFrame ?: Bitmap.createBitmap(480,640,Bitmap.Config.ARGB_8888).also {it.eraseColor(Color.BLACK)}
        if(hud!=null) {
            val scale=minOf(frame.width.toFloat()/hud.width,frame.height.toFloat()/hud.height)
            val width=hud.width*scale
            Canvas(frame).drawBitmap(hud,null,RectF((frame.width-width)/2,0f,(frame.width+width)/2,hud.height*scale),Paint(Paint.FILTER_BITMAP_FLAG))
        }
        return frame
    }
    private fun savePhoto(frame:Bitmap) {
        val store=context.contentResolver
        val uri=store.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI,mediaValues(false)) ?: error("Cannot create screenshot")
        try {
            store.openOutputStream(uri)?.use { check(frame.compress(Bitmap.CompressFormat.PNG,100,it)) } ?: error("Cannot write screenshot")
            store.update(uri,ContentValues().apply {put(MediaStore.MediaColumns.IS_PENDING,0)},null,null)
        } catch(e:Exception) { store.delete(uri,null,null);throw e }
    }
    private class Movie(context:Context,width:Int,height:Int) {
        val file=File.createTempFile("pov-video-", ".mp4",context.cacheDir)
        val start=SystemClock.elapsedRealtime()
        private val recorder=MediaRecorder()
        private val surface:Surface
        init {
            try {
                recorder.setVideoSource(MediaRecorder.VideoSource.SURFACE)
                recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264)
                recorder.setVideoSize(width,height);recorder.setVideoFrameRate(15);recorder.setVideoEncodingBitRate(if(width*height>=1280*720) 5_000_000 else 2_500_000)
                recorder.setOutputFile(file.path);recorder.prepare()
                surface=recorder.surface
                recorder.start()
            } catch(e:Exception) {recorder.release();file.delete();throw e}
        }
        fun frame(bitmap:Bitmap) {
            val canvas=surface.lockHardwareCanvas()
            try { canvas.drawBitmap(bitmap,null,Rect(0,0,canvas.width,canvas.height),null) }
            finally { surface.unlockCanvasAndPost(canvas) }
        }
        fun finish() {
            try { recorder.stop() } finally {surface.release();recorder.release()}
        }
    }
    private companion object {
        fun mediaValues(video:Boolean)=ContentValues().apply {
            val name="MoCHI-"+System.currentTimeMillis()
            put(MediaStore.MediaColumns.DISPLAY_NAME,name+if(video) ".mp4" else ".png")
            put(MediaStore.MediaColumns.MIME_TYPE,if(video) "video/mp4" else "image/png")
            put(MediaStore.MediaColumns.RELATIVE_PATH,(if(video) "Movies/" else "Pictures/")+"MoCHI-Glasses")
            put(MediaStore.MediaColumns.IS_PENDING,1)
        }
    }
}
