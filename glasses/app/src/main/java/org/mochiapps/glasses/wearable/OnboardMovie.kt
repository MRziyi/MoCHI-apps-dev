package org.mochiapps.glasses.wearable

import android.content.Context
import android.graphics.Bitmap
import android.graphics.SurfaceTexture
import android.media.MediaRecorder
import android.opengl.*
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.FutureTask
import java.util.concurrent.atomic.AtomicReference

/** Camera2 writes this surface independently of the Bluetooth preview encoder. */
internal class OnboardMovie(ctx:Context,val rotation:Int,val started:(Long)->Unit) {
    val file=File.createTempFile("master-", ".mp4",ctx.cacheDir)
    private val thread=HandlerThread("PovCompositor").apply { start() }
    private val handler=Handler(thread.looper)
    private val recorder=MediaRecorder()
    private lateinit var target:Surface
    private lateinit var texture:SurfaceTexture
    lateinit var cameraSurface:Surface
        private set
    private var display=EGL14.EGL_NO_DISPLAY
    private var context=EGL14.EGL_NO_CONTEXT
    private var window=EGL14.EGL_NO_SURFACE
    private val ids=IntArray(2)
    private var cameraProgram=0
    private var hudProgram=0
    private val matrix=FloatArray(16)
    private val identity=FloatArray(16).apply { Matrix.setIdentityM(this,0) }
    private val points=ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
        put(floatArrayOf(-1f,-1f,1f,-1f,-1f,1f,1f,1f));position(0)
    }
    private val upright=rotation%180!=0
    private val width=if(upright)1080 else 1920
    private val height=if(upright)1920 else 1080
    private val overlay=AtomicReference<Bitmap?>()
    private var uploaded:Bitmap?=null
    private val photo=AtomicReference<kotlinx.coroutines.CompletableDeferred<Bitmap>?>()
    suspend fun photograph():ByteArray {
        val next=kotlinx.coroutines.CompletableDeferred<Bitmap>()
        check(photo.compareAndSet(null,next)) { "Another photo is in progress" }
        try {
            val bitmap=kotlinx.coroutines.withTimeout(3500) {next.await()}
            return kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
                try {
                    val data=java.io.ByteArrayOutputStream()
                    for(quality in listOf(94,85,72,55)) {
                        data.reset()
                        if(bitmap.compress(Bitmap.CompressFormat.JPEG,quality,data) && data.size()<=org.mochiapps.glasses.shared.RemoteLink.MAX_IMAGE)
                            return@withContext data.toByteArray()
                    }
                    error("Photo exceeds the glasses transfer limit")
                } finally {bitmap.recycle()}
            }
        } finally {photo.compareAndSet(next,null);next.cancel()}
    }
    private var frames=0
    @Volatile private var failure:Exception?=null
    fun overlay(bitmap:Bitmap?) { overlay.set(bitmap) }
    private fun <T> gl(block:()->T):T {
        val future=FutureTask(block)
        check(handler.post(future))
        return future.get()
    }
    init {
        try { gl {
            recorder.setVideoSource(MediaRecorder.VideoSource.SURFACE)
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264)
            recorder.setVideoSize(width,height);recorder.setVideoFrameRate(30);recorder.setVideoEncodingBitRate(12_000_000)
            recorder.setOutputFile(file.path);recorder.prepare();target=recorder.surface
            display=EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
            check(EGL14.eglInitialize(display,IntArray(1),0,IntArray(1),0))
            val configs=arrayOfNulls<EGLConfig>(1)
            val attrs=intArrayOf(EGL14.EGL_RED_SIZE,8,EGL14.EGL_GREEN_SIZE,8,EGL14.EGL_BLUE_SIZE,8,
                EGL14.EGL_SURFACE_TYPE,EGL14.EGL_WINDOW_BIT,EGL14.EGL_RENDERABLE_TYPE,EGL14.EGL_OPENGL_ES2_BIT,0x3142,1,EGL14.EGL_NONE)
            check(EGL14.eglChooseConfig(display,attrs,0,configs,0,1,IntArray(1),0) && configs[0]!=null)
            context=EGL14.eglCreateContext(display,configs[0],EGL14.EGL_NO_CONTEXT,intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION,2,EGL14.EGL_NONE),0)
            window=EGL14.eglCreateWindowSurface(display,configs[0],target,intArrayOf(EGL14.EGL_NONE),0)
            check(EGL14.eglMakeCurrent(display,window,window,context))
            GLES20.glGenTextures(2,ids,0)
            for(i in ids.indices) {
                val type=if(i==0) GLES11Ext.GL_TEXTURE_EXTERNAL_OES else GLES20.GL_TEXTURE_2D
                GLES20.glBindTexture(type,ids[i])
                for(param in listOf(GLES20.GL_TEXTURE_MIN_FILTER,GLES20.GL_TEXTURE_MAG_FILTER))
                    GLES20.glTexParameteri(type,param,GLES20.GL_LINEAR)
                for(param in listOf(GLES20.GL_TEXTURE_WRAP_S,GLES20.GL_TEXTURE_WRAP_T))
                    GLES20.glTexParameteri(type,param,GLES20.GL_CLAMP_TO_EDGE)
            }
            cameraProgram=program(true);hudProgram=program(false)
            texture=SurfaceTexture(ids[0]).apply {setDefaultBufferSize(1920,1080)}
            cameraSurface=Surface(texture)
            recorder.start()
            texture.setOnFrameAvailableListener({
                if(failure==null) try {draw()} catch(e:Exception){failure=e}
            },handler)
        } } catch(e:Exception){gl {release()};thread.quitSafely();file.delete();throw e}
    }
    private fun program(camera:Boolean):Int {
        val vertex="attribute vec2 p; uniform mat4 tex; uniform vec2 rot; uniform vec2 scale; varying vec2 uv; void main(){gl_Position=vec4(vec2(rot.x*p.x+rot.y*p.y,-rot.y*p.x+rot.x*p.y)*scale,0.,1.); uv=(tex*vec4((p+1.)*.5,0.,1.)).xy;}"
        val fragment=if(camera) "#extension GL_OES_EGL_image_external : require\nprecision mediump float; uniform samplerExternalOES img; varying vec2 uv; void main(){gl_FragColor=texture2D(img,uv);}"
            else "precision mediump float; uniform sampler2D img; uniform vec2 texel; varying vec2 uv; void main(){vec2 q=vec2(uv.x,1.-uv.y);vec4 c=texture2D(img,q);float edge=max(max(texture2D(img,q+vec2(texel.x,0.)).a,texture2D(img,q-vec2(texel.x,0.)).a),max(texture2D(img,q+vec2(0.,texel.y)).a,texture2D(img,q-vec2(0.,texel.y)).a));vec4 bright=min(c*1.5,vec4(1.));gl_FragColor=vec4(bright.rgb,max(bright.a,edge*.58));}"
        fun shader(type:Int,src:String)=GLES20.glCreateShader(type).also {
            GLES20.glShaderSource(it,src);GLES20.glCompileShader(it)
            val ok=IntArray(1);GLES20.glGetShaderiv(it,GLES20.GL_COMPILE_STATUS,ok,0);check(ok[0]!=0){GLES20.glGetShaderInfoLog(it)}
        }
        return GLES20.glCreateProgram().also {
            GLES20.glAttachShader(it,shader(GLES20.GL_VERTEX_SHADER,vertex));GLES20.glAttachShader(it,shader(GLES20.GL_FRAGMENT_SHADER,fragment))
            GLES20.glLinkProgram(it)
            val ok=IntArray(1);GLES20.glGetProgramiv(it,GLES20.GL_LINK_STATUS,ok,0);check(ok[0]!=0){GLES20.glGetProgramInfoLog(it)}
        }
    }
    private fun quad(program:Int,angle:Int,tex:FloatArray,sx:Float,sy:Float) {
        GLES20.glUseProgram(program)
        val radians=Math.toRadians(angle.toDouble())
        GLES20.glUniform2f(GLES20.glGetUniformLocation(program,"rot"),kotlin.math.cos(radians).toFloat(),kotlin.math.sin(radians).toFloat())
        GLES20.glUniform2f(GLES20.glGetUniformLocation(program,"scale"),sx,sy)
        GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(program,"tex"),1,false,tex,0)
        val loc=GLES20.glGetAttribLocation(program,"p");GLES20.glEnableVertexAttribArray(loc)
        GLES20.glVertexAttribPointer(loc,2,GLES20.GL_FLOAT,false,0,points)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP,0,4)
    }
    private fun draw() {
        texture.updateTexImage();texture.getTransformMatrix(matrix)
        GLES20.glViewport(0,0,width,height);GLES20.glDisable(GLES20.GL_BLEND)
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES,ids[0]);quad(cameraProgram,if(kotlin.math.abs(matrix[4])>kotlin.math.abs(matrix[0])) 0 else rotation,matrix,1f,1f)
        photo.getAndSet(null)?.let { request ->
            try {
                val rgba=ByteBuffer.allocateDirect(width*height*4).order(ByteOrder.nativeOrder())
                GLES20.glReadPixels(0,0,width,height,GLES20.GL_RGBA,GLES20.GL_UNSIGNED_BYTE,rgba)
                check(GLES20.glGetError()==GLES20.GL_NO_ERROR)
                val raw=Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888)
                raw.copyPixelsFromBuffer(rgba)
                val flipped=try {Bitmap.createBitmap(raw,0,0,width,height,android.graphics.Matrix().apply {setScale(1f,-1f)},true)} finally {raw.recycle()}
                if(!request.complete(flipped)) flipped.recycle()
            } catch(e:Exception){request.completeExceptionally(e)}
        }
        val bitmap=overlay.get()
        if(bitmap!=null) {
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D,ids[1])
            if(uploaded!==bitmap){GLUtils.texImage2D(GLES20.GL_TEXTURE_2D,0,bitmap,0);uploaded=bitmap}
            val scale=minOf(width.toFloat()/bitmap.width,height.toFloat()/bitmap.height)
            val h=(bitmap.height*scale).toInt()
            GLES20.glViewport(0,height-h,width,h)
            GLES20.glEnable(GLES20.GL_BLEND);GLES20.glBlendFunc(GLES20.GL_ONE,GLES20.GL_ONE_MINUS_SRC_ALPHA)
            GLES20.glUseProgram(hudProgram)
            GLES20.glUniform2f(GLES20.glGetUniformLocation(hudProgram,"texel"),1f/bitmap.width,1f/bitmap.height)
            quad(hudProgram,0,identity,bitmap.width*scale/width,1f)
        }
        EGLExt.eglPresentationTimeANDROID(display,window,texture.timestamp)
        check(EGL14.eglSwapBuffers(display,window))
        if(frames++==0) {
            started(android.os.SystemClock.elapsedRealtimeNanos()/1000)
        }
    }
    fun finish() {
        photo.getAndSet(null)?.cancel()
        try { gl {
            try {texture.setOnFrameAvailableListener(null);recorder.stop();failure?.let { throw it };check(frames>0)}
            finally {release()}
        } } finally {thread.quitSafely()}
    }
    private fun release() {
        if(::cameraSurface.isInitialized)cameraSurface.release()
        if(::texture.isInitialized)texture.release()
        if(display!=EGL14.EGL_NO_DISPLAY) {
            EGL14.eglMakeCurrent(display,EGL14.EGL_NO_SURFACE,EGL14.EGL_NO_SURFACE,EGL14.EGL_NO_CONTEXT)
            if(window!=EGL14.EGL_NO_SURFACE)EGL14.eglDestroySurface(display,window)
            if(context!=EGL14.EGL_NO_CONTEXT)EGL14.eglDestroyContext(display,context)
            EGL14.eglTerminate(display);EGL14.eglReleaseThread()
        }
        if(::target.isInitialized)target.release()
        recorder.release()
    }
}
