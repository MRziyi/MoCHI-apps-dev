package org.mochiapps.glasses.shared

import android.annotation.SuppressLint
import android.content.Context
import android.media.*
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel

/** One physical mic, independently subscribed to by speech input and an opted-in POV recording. */
internal object GlassesMic {
    private val clients=mutableSetOf<Channel<ByteArray>>()
    private var job:Job?=null
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.IO)
    private var ready=CompletableDeferred<Unit>()
    /** Demo input for debuggable builds: 16 kHz PCM mixed into the live microphone, as if the wearer spoke. */
    @Volatile private var injected:ByteArray?=null
    private var injectedAt=0
    /** Demo input: background noise looped under the microphone until cleared, for testing without a loudspeaker. */
    @Volatile private var noise:ByteArray?=null
    private var noiseAt=0
    fun inject(pcm:ByteArray) { injectedAt=0; injected=pcm }
    fun noise(pcm:ByteArray?) { noiseAt=0; noise=pcm?.takeIf { it.size>=2 } }
    suspend fun listen(context:Context, continuous:Boolean,opened:suspend ()->Unit,finished:()->Boolean,frame:suspend (ByteArray)->Unit) {
        val channel=Channel<ByteArray>(100)
        val gate=synchronized(this) {
            clients.add(channel)
            if(job==null) {
                ready=CompletableDeferred()
                val current=ready
                job=scope.launch { capture(context.applicationContext,current,continuous) }
            }
            ready
        }
        try {
            gate.await();opened()
            while(!finished()) frame(channel.receive())
        } finally {
            synchronized(this) { clients.remove(channel) }
            channel.cancel()
        }
    }
    @SuppressLint("MissingPermission")
    private suspend fun capture(ctx:Context,gate:CompletableDeferred<Unit>,continuous:Boolean) {
        var mic:AudioRecord?=null
        var echo:android.media.audiofx.AcousticEchoCanceler?=null
        try {
            val rate=VoiceCapture.RATE
            fun open(mask:Int,buffer:Int)=AudioRecord.Builder()
                .setAudioSource(if(continuous) MediaRecorder.AudioSource.VOICE_COMMUNICATION else MediaRecorder.AudioSource.MIC)
                .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(mask).setSampleRate(rate).build())
                .setBufferSizeInBytes(buffer).build()
            val array=if(continuous) null else runCatching {open(0x6000FC,65536)}.getOrNull()
            val multi=array?.state==AudioRecord.STATE_INITIALIZED
            val input=if(multi) array!! else {
                array?.release()
                open(AudioFormat.CHANNEL_IN_MONO,maxOf(8192,AudioRecord.getMinBufferSize(rate,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT)))
            }
            mic=input
            ctx.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_INPUTS)
                .firstOrNull { it.type==AudioDeviceInfo.TYPE_BUILTIN_MIC }?.let(input::setPreferredDevice)
            if(continuous) echo=runCatching { android.media.audiofx.AcousticEchoCanceler.create(input.audioSessionId)?.apply { enabled=true } }.getOrNull()
            input.startRecording();check(input.recordingState==AudioRecord.RECORDSTATE_RECORDING)
            gate.complete(Unit)
            val channels=if(multi) 8 else 1
            val buf=ByteArray(1280*channels)
            while(true) {
                synchronized(this) {
                    if(clients.isEmpty()) {
                        input.stop();input.release();mic=null;job=null
                        return
                    }
                }
                val n=input.read(buf,0,buf.size)
                check(n>=0) { "Glasses microphone read failed" }
                if(n>0) {
                    val bytes=mixDemo(if(channels==1) buf.copyOf(n) else ByteArray(n/(channels*2)*2) { i -> buf[i/2*channels*2+i%2] })
                    synchronized(this) {
                        clients.forEach { if(it.trySend(bytes).isFailure) it.close(IllegalStateException("Microphone consumer too slow")) }
                    }
                }
            }
        } catch(e:Exception) {
            synchronized(this) { gate.completeExceptionally(e);clients.forEach { it.close(e) };clients.clear();job=null }
        } finally { echo?.release();mic?.release() }
    }

    private fun mixDemo(out:ByteArray):ByteArray {
        noise?.let { bed -> noiseAt=mix(out,bed,noiseAt,loop=true) }
        injected?.let { voice -> injectedAt=mix(out,voice,injectedAt,loop=false); if(injectedAt+1>=voice.size) injected=null }
        return out
    }
    private fun mix(out:ByteArray,source:ByteArray,start:Int,loop:Boolean):Int {
        var at=start; var i=0
        while(i+1<out.size) {
            if(at+1>=source.size) { if(loop) at=0 else break }
            val a=(out[i].toInt() and 255) or (out[i+1].toInt() shl 8)
            val b=(source[at].toInt() and 255) or (source[at+1].toInt() shl 8)
            val sum=(a.toShort()+b.toShort()).coerceIn(-32768,32767)
            out[i]=sum.toByte(); out[i+1]=(sum shr 8).toByte()
            i+=2; at+=2
        }
        return at
    }
}
