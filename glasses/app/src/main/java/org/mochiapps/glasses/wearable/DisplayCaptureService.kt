package org.mochiapps.glasses.wearable

import android.accessibilityservice.AccessibilityService
import android.graphics.Bitmap
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import kotlinx.coroutines.*
import kotlin.coroutines.resume

/** The wearer enables this service separately to include other apps in an explicit capture. */
class DisplayCaptureService : AccessibilityService() {
    companion object {
        internal var active:DisplayCaptureService?=null
            private set
    }
    override fun onServiceConnected(){super.onServiceConnected();active=this}
    override fun onDestroy(){if(active===this) active=null;super.onDestroy()}
    override fun onInterrupt()=Unit
    override fun onAccessibilityEvent(event:AccessibilityEvent?)=Unit

    internal suspend fun frame():Bitmap? {
        val image=suspendCancellableCoroutine<Bitmap?> { continuation ->
            takeScreenshot(Display.DEFAULT_DISPLAY,mainExecutor,object:TakeScreenshotCallback {
                override fun onSuccess(result:ScreenshotResult) {
                    result.hardwareBuffer.use { buffer ->
                        if(!continuation.isActive) return
                        val wrapped=Bitmap.wrapHardwareBuffer(buffer,result.colorSpace)
                        try { continuation.resume(wrapped?.copy(Bitmap.Config.ARGB_8888,true)) }
                        finally { wrapped?.recycle() }
                    }
                }
                override fun onFailure(code:Int){if(continuation.isActive) continuation.resume(null)}
            })
        } ?: return null
        return withContext(Dispatchers.Default) {
            // A black display pixel emits no light through the optical combiner.
            val pixels=IntArray(image.width*image.height)
            image.getPixels(pixels,0,image.width,0,0,image.width,image.height)
            for(i in pixels.indices) {
                val color=pixels[i]
                val r=color ushr 16 and 255;val g=color ushr 8 and 255;val b=color and 255
                val a=maxOf(r,g,b)
                pixels[i]=if(a==0) 0 else (a shl 24) or ((r*255/a) shl 16) or ((g*255/a) shl 8) or (b*255/a)
            }
            image.setPixels(pixels,0,image.width,0,0,image.width,image.height)
            image
        }
    }
}
