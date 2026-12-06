package org.mochiapps.glasses.shared

import android.content.*
import android.media.*
import android.provider.MediaStore
import java.io.File

internal object CaptureMux {
        fun publish(context:Context,file:File?,start:Long,elapsedUs:Long,tracks:Map<String,File>,audioStart:Long):android.net.Uri {
            val store=context.contentResolver
            val values=ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME,"MoCHI-"+System.currentTimeMillis()+".mp4")
                put(MediaStore.MediaColumns.MIME_TYPE,"video/mp4")
                put(MediaStore.MediaColumns.RELATIVE_PATH,"Movies/MoCHI-Glasses")
                put(MediaStore.MediaColumns.IS_PENDING,1)
            }
            if(file==null) {
                values.put(MediaStore.MediaColumns.DISPLAY_NAME,"MoCHI-"+System.currentTimeMillis()+".m4a")
                values.put(MediaStore.MediaColumns.MIME_TYPE,"audio/mp4")
                values.put(MediaStore.MediaColumns.RELATIVE_PATH,"Music/MoCHI-Glasses")
            }
            val uri=store.insert(if(file==null) MediaStore.Audio.Media.EXTERNAL_CONTENT_URI else MediaStore.Video.Media.EXTERNAL_CONTENT_URI,values) ?: error("Cannot create recording")
            val sources=mutableListOf<MediaExtractor>()
            try {
                store.openFileDescriptor(uri,"rw")!!.use { fd ->
                    val mux=MediaMuxer(fd.fileDescriptor,MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
                    try {
                        val offsets=mutableListOf<Long>()
                        fun add(source:File,offset:Long) {
                            val ex=MediaExtractor();sources.add(ex)
                            ex.setDataSource(source.path)
                            mux.addTrack(ex.getTrackFormat(0));ex.selectTrack(0)
                            offsets.add(offset)
                        }
                        if(file!=null) add(file,0)
                        val duration=sources.firstOrNull()?.getTrackFormat(0)?.getLong(MediaFormat.KEY_DURATION) ?: elapsedUs
                        // Put the clean speaker track first for conventional single-track players.
                        for(key in listOf("output","mic")) tracks[key]?.let { add(it,(audioStart-start)*1000) }
                        mux.start()
                        val buffer=java.nio.ByteBuffer.allocateDirect(1024*1024)
                        val info=MediaCodec.BufferInfo()
                        while(true) {
                            val index=sources.indices.filter { sources[it].sampleTime>=0 }.minByOrNull { sources[it].sampleTime+offsets[it] } ?: break
                            val ex=sources[index];val time=ex.sampleTime+offsets[index]
                            if(time>duration)break
                            if(time>=0) {
                                buffer.clear()
                                val size=ex.readSampleData(buffer,0)
                                if(size>=0) {
                                    info.set(0,size,time,if(ex.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC!=0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0)
                                    mux.writeSampleData(index,buffer,info)
                                }
                            }
                            ex.advance()
                        }
                        mux.stop()
                    } finally {mux.release()}
                }
                store.update(uri,ContentValues().apply {put(MediaStore.MediaColumns.IS_PENDING,0)},null,null)
                return uri
            } catch(e:Exception) { store.delete(uri,null,null);throw e }
            finally {sources.forEach {it.release()}}
        }
}
