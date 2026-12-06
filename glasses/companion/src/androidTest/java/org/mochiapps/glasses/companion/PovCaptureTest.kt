package org.mochiapps.glasses.companion

import android.content.ContentUris
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.provider.MediaStore
import android.test.InstrumentationTestCase
import kotlinx.coroutines.*
import java.io.ByteArrayOutputStream

@Suppress("DEPRECATION")
class PovCaptureTest:InstrumentationTestCase() {
    fun testHudOnlyScreenshotUsesReceivedPixelsWithoutOpeningCamera() = runBlocking {
        val ctx=instrumentation.context
        val prefs=ctx.getSharedPreferences("pov_capture",0)
        val before=prefs.all
        val store=ctx.contentResolver
        var token=""
        val capture=PovCapture(ctx) { if(it.optString("type")=="povHud") token=it.getString("token") }
        val collection=MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        fun latest()=store.query(collection,arrayOf("_id"),"relative_path=? AND owner_package_name=?",
            arrayOf("Pictures/MoCHI-Glasses/",ctx.packageName),"_id DESC")!!.use { if(it.moveToFirst()) it.getLong(0) else 0L }
        val original=latest()
        try {
            withContext(Dispatchers.Main) {
                capture.option("camera",false);capture.option("hud",true)
                capture.photograph("",0) { error("HUD-only must not open camera") }
                assertTrue(token.isNotEmpty())
                val bitmap=Bitmap.createBitmap(60,80,Bitmap.Config.ARGB_8888)
                bitmap.eraseColor(Color.GREEN)
                val png=ByteArrayOutputStream()
                bitmap.compress(Bitmap.CompressFormat.PNG,100,png)
                capture.overlay(token,png.toByteArray())
                withTimeout(5000) { while(capture.takingPhoto) delay(25) }
                assertTrue(capture.status,capture.status.startsWith("Screenshot saved"))
            }
            val id=latest()
            assertTrue(id>original)
            val uri=ContentUris.withAppendedId(collection,id)
            val result=store.openInputStream(uri)!!.use(BitmapFactory::decodeStream)
            assertEquals(Color.GREEN,result.getPixel(result.width/2,result.height/2))
        } finally {
            val id=latest()
            if(id>original) store.delete(ContentUris.withAppendedId(collection,id),null,null)
            prefs.edit().clear().apply { before.forEach { (k,v) -> if(v is Boolean) putBoolean(k,v) } }.commit()
        }
        Unit
    }
}
