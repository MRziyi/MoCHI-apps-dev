package org.mochiapps.glasses.wearable

import android.content.Context
import android.graphics.Bitmap
import java.io.File
import android.view.Surface
import kotlinx.coroutines.*
import org.mochiapps.glasses.shared.CaptureMux
import org.mochiapps.glasses.shared.RemoteLink

internal class OnboardSession(private val ctx:Context,private val scope:CoroutineScope,private val peer:RemoteLink,
    val id:String,private val rotation:Int,private val hud:Boolean,private val mic:Boolean,private val output:Boolean,
    private val snapshot:suspend ()->Bitmap?,private val status:(String,Boolean)->Unit) {
    @Volatile private var video:OnboardMovie?=null
    suspend fun photograph()=requireNotNull(video) { "Recording camera is opening" }.photograph()
    private var sound:PovSound?=null
    private var hudJob:Job?=null
    @Volatile private var start=0L
    private var finished=false
    @Synchronized fun attach():Surface {
        check(!finished)
        val movie=OnboardMovie(ctx,rotation){ time ->
            start=time/1000
            scope.launch {status("Recording on glasses.",false)}
        }
        video=movie
        sound=PovSound(ctx,peer,id,mic,output,scope,local={files,audioStart->
            publish(movie,files,audioStart,false)
        },failed={
            runCatching {publish(movie,emptyMap(),start,true)}.onFailure { problem ->
                scope.launch {status("Could not publish recording: "+problem.message,true)}
            }
        })
        if(hud) hudJob=scope.launch {
            var previous:Bitmap?=null
            while(isActive) {
                val frame=try {snapshot()} catch(_:SecurityException){null} catch(_:IllegalStateException){null}
                if(frame==null || previous==null || !frame.sameAs(previous)) {
                    movie.overlay(frame);previous=frame
                } else frame.recycle()
                delay(if(DisplayCaptureService.active!=null) 575 else 120)
            }
        }
        return movie.cameraSurface
    }
    private fun publish(movie:OnboardMovie,tracks:Map<String,File>,audioStart:Long,partial:Boolean) {
        val began=android.os.SystemClock.elapsedRealtime()
        CaptureMux.publish(ctx,movie.file,start,0,tracks,audioStart)
        android.util.Log.i("MoCHIMaster","MP4 finalization: ${android.os.SystemClock.elapsedRealtime()-began}ms")
        movie.file.delete()
        scope.launch {status(if(partial) "Saved video on glasses. Audio finalization failed." else "Saved to Movies/MoCHI-Glasses on glasses.",true)}
    }
    @Synchronized fun stopBeforeAttach(reason:String?=null) {
        if(video!=null || finished) return
        if(reason==null) finish()
        else {
            finished=true
            scope.launch { status(reason,true) }
        }
    }
    @Synchronized fun finish() {
        if(finished)return
        finished=true;hudJob?.cancel()
        try {
            val movie=video ?: error("Recording ended before camera opened")
            movie.finish()
            sound?.finish(true)
        } catch(e:Exception) {
            sound?.finish(false);video?.file?.delete()
            scope.launch {status("Recording failed: "+(e.cause?.message ?: e.message),true)}
        }
    }
}
