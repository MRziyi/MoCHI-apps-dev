package org.mochiapps.glasses.wearable

import android.media.*
import android.os.SystemClock
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.*
import org.mochiapps.glasses.shared.PlaybackTap

/** Mirror only the elapsed part of locally played prompts, including the offline Ogg fallback. */
internal class ClipAudioTap {
    private var job:Job?=null
    fun stop() {job?.cancel();job=null}
    fun play(player:MediaPlayer,speed:Float,source:(MediaExtractor)->Unit) {
        stop()
        job=CoroutineScope(Dispatchers.Main.immediate).launch {
            var decoded:Clip?=null
            var last=0
            try {
                while(isActive) {
                    val sink=PlaybackTap.samples
                    val pos=player.currentPosition
                    if(sink!=null && pos>last) {
                        val samples=decoded ?: withContext(Dispatchers.IO){decode(source)}.also {decoded=it}
                        val step=2*samples.channels
                        fun offset(ms:Int)=((ms.toLong()*samples.rate/1000)*step).coerceIn(0,samples.bytes.size.toLong()).toInt()
                        val a=offset(last);val b=offset(pos)
                        if(b>a) sink(player,SystemClock.elapsedRealtimeNanos()/1000-((pos-last)*1000L/speed).toLong(),
                            samples.bytes.copyOfRange(a,b),samples.rate,samples.channels,speed)
                    }
                    last=pos;delay(if(sink==null) 180 else 30)
                }
            } catch(e:CancellationException){throw e}
            catch(e:Exception){android.util.Log.w("MoCHICapture","Prompt audio capture failed",e);PlaybackTap.failure?.invoke("Could not capture a playback clip")}
        }
    }
    private data class Clip(val bytes:ByteArray,val rate:Int,val channels:Int)
    private fun decode(source:(MediaExtractor)->Unit):Clip {
        val ex=MediaExtractor()
        try {
            source(ex)
            val index=(0 until ex.trackCount).first {ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/")==true}
            ex.selectTrack(index)
            var format=ex.getTrackFormat(index)
            val mime=format.getString(MediaFormat.KEY_MIME)!!
            val data=ByteArrayOutputStream()
            if(mime=="audio/raw") {
                val buf=java.nio.ByteBuffer.allocate(65536)
                while(ex.sampleTime>=0) {buf.clear();val n=ex.readSampleData(buf,0);if(n<0)break;data.write(buf.array(),0,n);ex.advance()}
            } else {
                val codec=MediaCodec.createDecoderByType(mime)
                try {
                    codec.configure(format,null,null,0);codec.start()
                    var eos=false
                    val info=MediaCodec.BufferInfo()
                    while(true) {
                        if(!eos) {
                            val i=codec.dequeueInputBuffer(5000)
                            if(i>=0) {
                                val buf=codec.getInputBuffer(i)!!;buf.clear()
                                val n=ex.readSampleData(buf,0);eos=n<0
                                codec.queueInputBuffer(i,0,n.coerceAtLeast(0),ex.sampleTime.coerceAtLeast(0),if(eos) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
                                if(!eos)ex.advance()
                            }
                        }
                        val i=codec.dequeueOutputBuffer(info,5000)
                        if(i==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED)format=codec.outputFormat
                        if(i>=0) {
                            val buf=codec.getOutputBuffer(i)!!
                            buf.position(info.offset);val part=ByteArray(info.size);buf.get(part);data.write(part)
                            codec.releaseOutputBuffer(i,false)
                            if(info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM!=0) break
                        }
                        check(data.size()<=16*1024*1024)
                    }
                } finally {codec.release()}
            }
            return Clip(data.toByteArray(),format.getInteger(MediaFormat.KEY_SAMPLE_RATE),format.getInteger(MediaFormat.KEY_CHANNEL_COUNT))
        } finally {ex.release()}
    }
}
