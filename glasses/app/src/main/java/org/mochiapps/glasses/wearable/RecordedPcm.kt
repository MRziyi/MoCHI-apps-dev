package org.mochiapps.glasses.wearable

import android.media.AudioFormat
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Mono PCM for the recording timeline, at the audible tempo and original pitch. */
@UnstableApi
internal class RecordedPcm(val inputRate:Int,val channels:Int,val speed:Float,val outputRate:Int) {
    private val processor=if(inputRate==outputRate && speed==1f) null else SonicAudioProcessor().apply {
        setSpeed(speed)
        setPitch(1f)
        setOutputSampleRateHz(outputRate)
        configure(AudioProcessor.AudioFormat(inputRate,1,AudioFormat.ENCODING_PCM_16BIT))
        flush()
    }

    fun input(pcm:ByteArray):ByteArray {
        require(channels in 1..2 && pcm.size % (channels*2)==0)
        val mono=if(channels==1) pcm else ByteArray(pcm.size/2).also { output ->
            for(i in output.indices step 2) {
                val a=sample(pcm,2*i)
                val b=sample(pcm,2*i+2)
                val mixed=(a+b)/2
                output[i]=mixed.toByte()
                output[i+1]=(mixed shr 8).toByte()
            }
        }
        val sonic=processor ?: return mono
        val input=ByteBuffer.allocateDirect(mono.size).order(ByteOrder.nativeOrder()).put(mono)
        input.flip()
        sonic.queueInput(input)
        return drain()
    }

    fun finish():ByteArray {
        val sonic=processor ?: return ByteArray(0)
        sonic.queueEndOfStream()
        val out=java.io.ByteArrayOutputStream()
        while(!sonic.isEnded) {
            val bytes=drain()
            if(bytes.isEmpty()) break
            out.write(bytes)
        }
        sonic.reset()
        return out.toByteArray()
    }

    private fun drain():ByteArray {
        val out=processor?.output ?: return ByteArray(0)
        return ByteArray(out.remaining()).also { out.get(it) }
    }

    private fun sample(bytes:ByteArray,offset:Int):Int =
        ((bytes[offset].toInt() and 255) or (bytes[offset+1].toInt() shl 8)).toShort().toInt()
}
