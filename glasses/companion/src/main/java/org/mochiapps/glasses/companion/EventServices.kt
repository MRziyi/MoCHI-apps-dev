package org.mochiapps.glasses.companion

import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal class ServiceHttpError(val status:Int) : IOException("Service returned HTTP $status.")

internal object EventServices {
    val http = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).callTimeout(45,TimeUnit.SECONDS).build()
    val json = "application/json".toMediaType()

    suspend fun bytes(request: Request, limit: Long): ByteArray = suspendCancellableCoroutine { cont ->
        val call=http.newCall(request)
        cont.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) { cont.resumeWithException(IOException("Service connection failed.")) }
            override fun onResponse(call: Call, response: Response) {
                try {
                    val bytes=response.use {
                        if (!it.isSuccessful) throw ServiceHttpError(it.code)
                        val source=requireNotNull(it.body).source()
                        check(!source.request(limit+1)) { "Service response exceeds size limit." }
                        source.readByteArray()
                    }
                    cont.resume(bytes)
                } catch(e: Exception) { cont.resumeWithException(e) }
            }
        })
    }

}

/** What the wearer said, the Guide's replies and tool arguments, for the demo scripts. Debug builds only. */
internal fun demoLog(message: String) { if (BuildConfig.DEBUG) android.util.Log.i("MoCHI-Demo", message) }
