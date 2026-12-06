package org.mochiapps.glasses.wearable

import android.os.Handler
import android.os.Looper
import android.view.KeyEvent

/** Rokid can report a notification-key tap at the start of a swipe. Wait for the rest of that gesture. */
internal object HudVoiceTap {
    private const val TAP_SCAN_CODE = 204
    private const val GESTURE_WINDOW_MS = 600L
    private val main = Handler(Looper.getMainLooper())
    private var pending: Runnable? = null
    private var lastDirectionAt = Long.MIN_VALUE
    fun direction(at: Long = android.os.SystemClock.uptimeMillis()) {
        lastDirectionAt = at
        cancel()
    }
    fun cancel() {
        pending?.let(main::removeCallbacks)
        pending = null
    }

    /** Returns false for directional keys so the HUD can still page. */
    fun handle(event: KeyEvent, onTap: (() -> Unit)?): Boolean {
        when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT,
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> {
                if (event.action == KeyEvent.ACTION_DOWN) direction(event.eventTime)
                return false
            }
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_DPAD_CENTER -> {
                if (event.action == KeyEvent.ACTION_DOWN) direction(event.eventTime)
                return true
            }
            KeyEvent.KEYCODE_NOTIFICATION -> {
                if (event.isCanceled) cancel()
                else if (event.action == KeyEvent.ACTION_UP && event.scanCode == TAP_SCAN_CODE &&
                    onTap != null && (lastDirectionAt !in event.downTime-100..event.eventTime)) {
                    if (pending!=null) return true // A repeated prefix must not restart the decision deadline.
                    val next = Runnable { pending = null; onTap() }
                    pending = next
                    main.postDelayed(next, GESTURE_WINDOW_MS)
                }
                return true
            }
            else -> return false
        }
    }
}
