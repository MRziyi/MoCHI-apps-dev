package org.mochiapps.glasses.wearable

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import android.view.WindowManager
import android.widget.FrameLayout
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.job

/** Keeps the physical Guide keys focused between explicit microphone captures. */
class GuideInputActivity : Activity() {
    companion object {
        private var active: GuideInputActivity? = null
        private var tap: (() -> Boolean)? = null
        private var page: ((Int) -> Unit)? = null
        private var opening = false
        internal val ownsKeys get() = opening || active != null
        /** Off the face the Guide keys wait on the card itself, so the app holds no task Rokid would close. */
        internal var suppressed = false

        internal fun show(context: Context, onTap: () -> Boolean, onPage: (Int) -> Unit) {
            tap=onTap
            page=onPage
            if (ownsKeys || suppressed) return
            opening=true
            try {
                context.startActivity(Intent(context, GuideInputActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION))
            } catch (_: IllegalStateException) { opening=false }
        }

        internal suspend fun recordInPlace(record:suspend ()->Unit):Boolean {
            val screen=active?.takeIf { it.resumed && !it.isFinishing } ?: return false
            val job=currentCoroutineContext().job
            screen.recording=job
            try { record() } finally { if(screen.recording===job) screen.recording=null }
            return true
        }

        internal fun close() {
            opening=false
            tap=null
            page=null
            val closing=active
            active=null
            closing?.finishAndRemoveTask()
        }
    }

    private var resumed=false
    private var recording:Job?=null
    private val back = HudBackInput()

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        opening=false
        if (tap==null) { finishAndRemoveTask(); return }
        active=this
        setShowWhenLocked(true)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(FrameLayout(this))
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (active===this && HudVoiceTap.handle(event) { if (active===this) tap?.invoke() }) return true
        if (back.handle(event, { page?.invoke(-1) }, { page?.invoke(1) })) return true
        return super.dispatchKeyEvent(event)
    }

    override fun onResume() { super.onResume();resumed=true }

    override fun onPause() {
        resumed=false
        recording?.cancel()
        HudVoiceTap.cancel()
        back.reset()
        super.onPause()
    }

    override fun onDestroy() {
        if (active===this) active=null
        super.onDestroy()
    }
}
