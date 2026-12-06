package org.mochiapps.glasses.wearable

import android.content.Context
import android.media.MediaPlayer
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/** Pairing must also be audible before a phone is reachable. The bootstrap clips were rendered
 * by the reference phone's offline engine. A paired phone can replace them with its selected voice. */
internal class SetupVoice(private val ctx:Context) {
    companion object {
        private var active:SetupVoice?=null
        fun silence(except:SetupVoice?=null) { if(active!==except)active?.stop() }
    }
    private val words=JSONObject(ctx.assets.open("setup_voice/index.json").bufferedReader().use { it.readText() })
    private val ids=words.keys().asSequence().associateBy { words.getString(it) }
    private val prefs=ctx.getSharedPreferences("setup_voice",Context.MODE_PRIVATE)
    private val recording=ClipAudioTap()
    private var player:MediaPlayer?=null
    val playing:Boolean get()=player!=null
    private var completion:((Boolean)->Unit)?=null
    private val pending=ArrayDeque<String>()
    private fun dir(profile:String):File {
        val hash=MessageDigest.getInstance("SHA-256").digest(profile.toByteArray()).joinToString(""){"%02x".format(it)}
        return File(ctx.filesDir,"setup-voices/"+hash)
    }
    fun configure(profile:String, rate:Float):JSONObject {
        prefs.edit().putFloat("rate",rate.coerceIn(.75f,2f)).apply()
        val missing=JSONObject()
        for(id in words.keys()) if(!File(dir(profile),id+".wav").isFile)missing.put(id,words.getString(id))
        if(missing.length()==0)prefs.edit().putString("profile",profile).apply()
        return missing
    }
    fun cache(profile:String,id:String,bytes:ByteArray) {
        if(!words.has(id))return
        val folder=dir(profile);folder.mkdirs()
        val tmp=File(folder,id+".tmp");tmp.writeBytes(bytes)
        if(tmp.renameTo(File(folder,id+".wav")) && words.keys().asSequence().all {File(folder,it+".wav").isFile})
            prefs.edit().putString("profile",profile).apply()
    }
    fun speak(lines:List<String>,onDone:((Boolean)->Unit)?=null) {
        silence();active=this;completion=onDone
        for(line in lines) {
            val exact=ids[line]
            if(exact!=null) pending.add(exact)
            else if(" · " in line && line.substringAfterLast(" · ").matches(Regex("[0-9A-Fa-f]{2}:[0-9A-Fa-f]{2}"))) {
                pending.add("p15");pending.add("p16")
                line.substringAfterLast(" · ").lowercase().filter { it!=':' }.forEach { pending.add("c"+it) }
            }
        }
        if(pending.isEmpty()) { stop();return }
        next()
    }
    private fun next() {
        recording.stop();player?.release();player=null
        val id=pending.removeFirstOrNull() ?: run { val callback=completion;completion=null;active=null;callback?.invoke(true);return }
        val mp=MediaPlayer();player=mp
        try {
            val file=prefs.getString("profile",null)?.let {File(dir(it),id+".wav")}
            if(file?.isFile==true)mp.setDataSource(file.path)
            else ctx.assets.openFd("setup_voice/"+id+".ogg").use {mp.setDataSource(it.fileDescriptor,it.startOffset,it.length)}
            mp.setOnPreparedListener { if(player===it){ it.playbackParams=it.playbackParams.setSpeed(prefs.getFloat("rate",1f));it.start()
                recording.play(it,prefs.getFloat("rate",1f)) { ex ->
                    if(file?.isFile==true) ex.setDataSource(file.path) else ctx.assets.openFd("setup_voice/"+id+".ogg").use { fd -> ex.setDataSource(fd.fileDescriptor,fd.startOffset,fd.length) }
                } } }
            mp.setOnCompletionListener { if(player===it)next() }
            mp.setOnErrorListener { p,_,_->if(player===p)stop();true }
            mp.prepareAsync()
        }catch(_:Exception){stop()}
    }
    fun stop(){recording.stop();if(active===this)active=null;pending.clear();player?.release();player=null;val callback=completion;completion=null;callback?.invoke(false)}
}
