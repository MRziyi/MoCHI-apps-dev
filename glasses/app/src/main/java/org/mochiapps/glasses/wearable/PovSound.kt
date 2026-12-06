package org.mochiapps.glasses.wearable

import android.content.Context
import android.media.*
import android.os.SystemClock
import kotlinx.coroutines.*
import org.json.JSONObject
import org.mochiapps.glasses.shared.*
import java.io.*

/** Capture to private scratch space; transfer after stopping so audio does not compete with live video. */
internal class PovSound(private val context:Context,private val peer:RemoteLink,private val token:String,
    mic:Boolean,output:Boolean,private val scope:CoroutineScope,private val local:((Map<String,File>,Long)->Unit)?=null,private val failed:((Exception)->Unit)?=null) {
    private val started=SystemClock.elapsedRealtimeNanos()/1000
    private val tracks=mutableMapOf<String,PcmFile>()
    private var microphone:Job?=null
    @Volatile private var error:String?=null
    private var closed=false
    private data class AudioBlock(val file:PcmFile,val source:Any,val at:Long,val bytes:ByteArray,val rate:Int,val channels:Int,val speed:Float)
    private val pending=kotlinx.coroutines.channels.Channel<AudioBlock>(512)
    private val disk=CoroutineScope(Dispatchers.IO).launch {
        for(b in pending) b.file.write(b.source,b.at,b.bytes,b.rate,b.channels,b.speed)
    }
    private fun offer(block:AudioBlock) {
        if(pending.trySend(block).isFailure && !closed)error="Recording storage is too slow."
    }
    init {
        if(output) {
            val track=PcmFile(24000);tracks["output"]=track
            PlaybackTap.failure={error=it}
            PlaybackTap.samples={source,at,pcm,rate,channels,speed -> offer(AudioBlock(track,source,at,pcm,rate,channels,speed))}
        }
        if(mic) {
            val track=PcmFile(16000);tracks["mic"]=track
            microphone=scope.launch(Dispatchers.IO) {
                try {
                    GlassesMic.listen(context,true,{}, {false}) { bytes ->
                        offer(AudioBlock(track,track,SystemClock.elapsedRealtimeNanos()/1000-bytes.size*1000000L/32000,bytes,16000,1,1f))
                    }
                } catch(e:CancellationException){throw e}
                catch(e:Exception){error=e.message ?: "Microphone failed"}
            }
        }
        if(local==null) peer.send(JSONObject().put("type","povAudioReady").put("token",token))
    }
    private inner class PcmFile(val rate:Int) {
        val path=File.createTempFile("pov-", ".pcm",context.cacheDir)
        val file=RandomAccessFile(path,"rw")
        var ended=false
        private inner class Segment(val pcm:RecordedPcm,var expectedEnd:Double,var cursor:Long)
        private val segments=mutableMapOf<Any,Segment>()

        @Synchronized fun write(sourceId:Any,at:Long,pcm:ByteArray,source:Int,channels:Int,speed:Float) {
            if(ended || pcm.isEmpty()) return
            try {
                val observed=((at-started).coerceAtLeast(0)*rate/1000000)*2
                val previous=segments[sourceId]
                val continuous=previous!=null && previous.pcm.inputRate==source &&
                    previous.pcm.channels==channels && previous.pcm.speed==speed &&
                    (sourceId===this || kotlin.math.abs(observed-previous.expectedEnd)<rate*2L/25)
                val segment=if(continuous) requireNotNull(previous) else {
                    previous?.let { writeSamples(it,it.pcm.finish()) }
                    Segment(RecordedPcm(source,channels,speed,rate),observed.toDouble(),observed)
                        .also { segments[sourceId]=it }
                }
                // The processor may retain a short lookahead. Keep a separate output cursor
                // so the delayed samples are placed at their actual playback time.
                segment.expectedEnd+=pcm.size.toDouble()*rate/source/channels/speed
                writeSamples(segment,segment.pcm.input(pcm))
            } catch(e:Exception){error=e.message;ended=true}
        }

        private fun writeSamples(segment:Segment,bytes:ByteArray) {
            if(bytes.isEmpty()) return
            val start=segment.cursor
            val overlap=(file.length()-start).coerceIn(0,bytes.size.toLong()).toInt() and -2
            file.seek(start)
            if(overlap>0) {
                val existing=ByteArray(overlap)
                file.readFully(existing)
                for(i in 0 until overlap step 2) {
                    val a=((existing[i].toInt() and 255) or (existing[i+1].toInt() shl 8)).toShort().toInt()
                    val b=((bytes[i].toInt() and 255) or (bytes[i+1].toInt() shl 8)).toShort().toInt()
                    val sum=(a+b).coerceIn(-32768,32767)
                    bytes[i]=sum.toByte();bytes[i+1]=(sum shr 8).toByte()
                }
                file.seek(start)
            }
            file.write(bytes)
            segment.cursor=start+bytes.size
        }

        @Synchronized fun close(){
            try {
                if(!ended) for(segment in segments.values) writeSamples(segment,segment.pcm.finish())
            } finally {
                ended=true
                segments.clear()
                file.close()
            }
        }
    }
    fun finish(send:Boolean) {
        if(closed) return
        closed=true;PlaybackTap.samples=null;PlaybackTap.failure=null;microphone?.cancel()
        val duration=(SystemClock.elapsedRealtimeNanos()/1000-started).coerceAtLeast(1000)
        CoroutineScope(Dispatchers.IO).launch {
            try {
                microphone?.join();pending.close();disk.join()
                tracks.values.forEach { it.close() }
                if(send) {
                    check(error==null){error ?: "Audio capture failed"}
                    val files=mutableMapOf<String,File>()
                    try {
                    val began=SystemClock.elapsedRealtime()
                    for(name in tracks.keys) files[name]=File.createTempFile("pov-", ".m4a",context.cacheDir)
                    coroutineScope {
                        tracks.map { (name,track) -> async(Dispatchers.IO) {
                            encode(track.path,files.getValue(name),track.rate,duration)
                        } }.awaitAll()
                    }
                    android.util.Log.i("MoCHIMaster","Audio finalization: ${SystemClock.elapsedRealtime()-began}ms for ${duration/1000}ms recording")
                    if(local==null) for((name,encoded) in files) encoded.inputStream().use { input ->
                        val buffer=ByteArray(24000)
                        while(true) {
                            val n=input.read(buffer)
                            if(n<0) break
                            peer.sendCaptureBytes("povAudioChunk",token,buffer.copyOf(n),name)
                        }
                    }
                    if(local!=null) local.invoke(files,started/1000)
                    else peer.sendAndWait(JSONObject().put("type","povAudioDone").put("token",token))
                    } finally {files.values.forEach {it.delete()} }
                }
            } catch(e:Exception) {
                if(send && failed!=null) failed.invoke(e) else if(send) peer.send(JSONObject().put("type","povAudioDone").put("token",token).put("error",e.message ?: "Cannot finalize audio"))
            } finally {tracks.values.forEach { runCatching {it.close()};it.path.delete() }}
        }
    }
    private fun encode(raw:File,out:File,rate:Int,duration:Long) {
        val codec=MediaCodec.createEncoderByType("audio/mp4a-latm")
        val mux=MediaMuxer(out.path,MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        try {
            val format=MediaFormat.createAudioFormat("audio/mp4a-latm",rate,1).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE,MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE,if(rate==16000) 48000 else 96000)
            }
            codec.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);codec.start()
            RandomAccessFile(raw,"rw").use { f ->
                val frames=duration*rate/1000000;f.setLength(frames*2)
                var pos=0L;var eos=false;var index=-1
                val info=MediaCodec.BufferInfo();val bytes=ByteArray(4096)
                while(true) {
                    if(!eos) {
                        val i=codec.dequeueInputBuffer(0)
                        if(i>=0) {
                            val buf=codec.getInputBuffer(i)!!;buf.clear()
                            val n=minOf(bytes.size.toLong(),buf.remaining().toLong(),(frames-pos)*2).toInt() and -2
                            if(n>0) {f.readFully(bytes,0,n);buf.put(bytes,0,n)} else eos=true
                            codec.queueInputBuffer(i,0,n,pos*1000000/rate,if(eos) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0);pos+=n/2
                        }
                    }
                    val i=codec.dequeueOutputBuffer(info,1000)
                    if(i==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){index=mux.addTrack(codec.outputFormat);mux.start()}
                    if(i>=0) {
                        if(info.size>0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG==0) mux.writeSampleData(index,codec.getOutputBuffer(i)!!,info)
                        codec.releaseOutputBuffer(i,false)
                        if(info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM!=0)break
                    }
                }
                mux.stop()
            }
        } finally { codec.release();mux.release() }
    }
}
