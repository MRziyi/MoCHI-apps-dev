package org.mochiapps.glasses.shared

/** PCM handed to the app's glasses speaker. Null except during explicitly selected output capture. */
internal object PlaybackTap {
    @Volatile var failure:((String)->Unit)?=null
    @Volatile var samples:((Any,Long,ByteArray,Int,Int,Float)->Unit)?=null
}
