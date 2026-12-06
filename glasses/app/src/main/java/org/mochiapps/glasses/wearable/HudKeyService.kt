package org.mochiapps.glasses.wearable

import android.accessibilityservice.AccessibilityService
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent

/** An opted-in HUD can receive swipes without owning window focus. System Back stays native. */
class HudKeyService : AccessibilityService() {
    companion object {
        internal var connected = false
            private set
        internal var route: ((KeyEvent) -> Boolean)? = null
        internal var connectionChanged: (() -> Unit)? = null
        internal var passingBack = false
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        connected = true
        connectionChanged?.invoke()
    }

    override fun onKeyEvent(event: KeyEvent): Boolean = when (event.keyCode) {
        KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT,
        KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_NOTIFICATION,
        KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_DPAD_CENTER -> route?.invoke(event) ?: false
        else -> false
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit
    override fun onDestroy() {
        connected = false
        passingBack = false
        connectionChanged?.invoke()
        super.onDestroy()
    }
}
