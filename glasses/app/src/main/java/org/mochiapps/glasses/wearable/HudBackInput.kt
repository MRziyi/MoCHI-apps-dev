package org.mochiapps.glasses.wearable

import android.view.KeyEvent

/** R08 reports each single-finger swipe as a pair of directional keys. */
internal class HudBackInput {
    private var first = 0
    private var at = 0L
    private var terminal = 0
    fun reset() { first = 0; terminal = 0 }
    fun handle(e: KeyEvent, dismiss: () -> Unit, confirm: (() -> Unit)? = null): Boolean {
        val key = e.keyCode
        if (key == KeyEvent.KEYCODE_DPAD_LEFT || (confirm != null && key == KeyEvent.KEYCODE_DPAD_RIGHT)) {
            if (e.action == KeyEvent.ACTION_DOWN) { first = key; at = e.eventTime; terminal = 0 }
            return true
        }
        if (e.action == KeyEvent.ACTION_DOWN && e.repeatCount == 0) {
            val back = first == KeyEvent.KEYCODE_DPAD_LEFT && key == KeyEvent.KEYCODE_DPAD_UP
            val forward = first == KeyEvent.KEYCODE_DPAD_RIGHT && key == KeyEvent.KEYCODE_DPAD_DOWN
            val vertical = first==0 && (key==KeyEvent.KEYCODE_DPAD_UP || (confirm!=null && key==KeyEvent.KEYCODE_DPAD_DOWN))
            terminal = if (vertical || (back || forward) && e.eventTime - at in 0..500) key else 0
            first = 0
        }
        if (terminal == 0 || key != terminal) return false
        if (e.action == KeyEvent.ACTION_UP) {
            reset()
            if (!e.isCanceled) {
                if (key == KeyEvent.KEYCODE_DPAD_UP) dismiss() else confirm?.invoke()
            }
        }
        return true
    }
}

/** The firmware sometimes publishes more than one broadcast for a single physical swipe. */
internal class HudBackSwipe {
    private var last:Long? = null

    fun accept(at:Long):Boolean {
        val previous=last
        last=at
        return previous==null || at-previous !in 0 until 250
    }
}
