package org.mochiapps.glasses.companion

import android.speech.tts.TextToSpeech
import android.speech.tts.Voice
import java.util.Locale

private fun offline(voice: Voice?) = voice != null && !voice.isNetworkConnectionRequired &&
    TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in voice.features.orEmpty()

internal fun installedVoices(engine: TextToSpeech): List<Voice> = engine.voices.orEmpty().filter(::offline)
    .sortedWith(compareBy<Voice> { it.locale.language != Locale.getDefault().language }
        .thenBy { it.locale.displayName }.thenBy { it.name })

internal fun selectInstalledVoice(engine: TextToSpeech, name: String = ""): Boolean {
    val current = engine.voice
    if (name.isNotEmpty() && current?.name == name && offline(current)) return true
    val preferred = if (name.isEmpty()) engine.defaultVoice else engine.voices.orEmpty().find { it.name == name }
    val choice = preferred?.takeIf(::offline) ?: installedVoices(engine).firstOrNull() ?: current?.takeIf(::offline) ?: return false
    return current?.name == choice.name || engine.setVoice(choice) == TextToSpeech.SUCCESS
}

/** A Mandarin reply uses an installed zh voice even when the preferred UI voice is English. */
internal fun mandarinReply(text: String): Boolean {
    if (text.any { it in '぀'..'ヿ' || it in '가'..'힯' }) return false
    return text.codePoints().anyMatch { Character.UnicodeScript.of(it)==Character.UnicodeScript.HAN }
}

internal fun selectReplyVoice(engine: TextToSpeech, preferred: String, text: String): Boolean {
    if (!mandarinReply(text)) return selectInstalledVoice(engine,preferred)
    val voice=installedVoices(engine).filter { it.locale.language=="zh" }
        .minWithOrNull(compareBy<Voice> { it.name!=preferred }.thenBy { it.locale.country!="CN" }.thenByDescending { it.quality })
        ?: return false
    return selectInstalledVoice(engine,voice.name)
}
