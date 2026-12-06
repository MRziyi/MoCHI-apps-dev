package org.mochiapps.glasses.wearable

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.PowerManager
import android.view.KeyEvent
import android.view.WindowManager
import android.widget.FrameLayout
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.job
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID

/** YodaOS grants camera access while a capture Activity is resumed. Back/Home ends the request. */
class PreviewActivity : Activity() {
    private class Request(val owner: Job, val voice: Boolean, val page: (Int) -> Unit, val voiceTap: (() -> Unit)?, val keepOnPause:()->Boolean) {
        val id = UUID.randomUUID().toString()
        val ready = CompletableDeferred<Unit>()
        var started = false
        var activity: PreviewActivity? = null
    }

    companion object {
        private var pending: Request? = null
        internal val openingOrActive get() = pending != null
        // Called on the main thread by the wearer-authorized companion service.
        internal suspend fun <T> capture(context: Context, label: String, voice: Boolean, page: (Int) -> Unit,
                                         voiceTap: (() -> Unit)?, keepOnPause:()->Boolean={false}, block: suspend () -> T): T {
            check(pending == null) { "Capture already active" }
            val r = Request(currentCoroutineContext().job, voice, page, voiceTap,keepOnPause)
            pending = r
            try {
                context.startActivity(Intent(context, PreviewActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
                    .putExtra("requestId", r.id).putExtra("label", label))
                val opened = withTimeoutOrNull(6000) {
                    while (!r.ready.isCompleted) {
                        r.activity?.signalVisible()
                        kotlinx.coroutines.delay(40)
                    }
                    true
                }
                if (opened != true) {
                    val activity=r.activity
                    val interactive=context.getSystemService(PowerManager::class.java).isInteractive
                    android.util.Log.w("GuideVoice","Capture window timeout: launched=${activity!=null}, resumed=${activity?.resumed}, interactive=$interactive")
                    error("Glasses capture window did not resume")
                }
                r.started = true
                return block()
            } finally {
                if (pending === r) pending = null
                r.activity?.finishAndRemoveTask()
            }
        }
    }

    private val back = HudBackInput()
    private var resumed = false

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val r = pending?.takeIf { it.id == intent.getStringExtra("requestId") }
        if (r == null) { finish(); return }
        r.activity = this
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        // The foreground activity owns capture permission and input. CompanionService owns all visible HUD content.
        setContentView(FrameLayout(this))
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val request = pending?.takeIf { it.activity === this }
        if (request!=null) {
            if (HudVoiceTap.handle(event) {
                    if (pending===request && resumed) request.voiceTap?.invoke()
                }) return true
            if (back.handle(event, { request.page(-1) }, { request.page(1) })) return true
            if (request.voice && event.keyCode==KeyEvent.KEYCODE_SETTINGS) return true
        }
        return super.dispatchKeyEvent(event)
    }

    private fun signalVisible() {
        val r = pending?.takeIf { it.activity === this } ?: return
        // The HUD may draw above us. Resuming grants the capture lifecycle independently of focus.
        if (resumed && getSystemService(PowerManager::class.java).isInteractive)
            r.ready.complete(Unit)
    }
    override fun onResume() {
        super.onResume(); resumed = true
        signalVisible()
    }
    override fun onWindowFocusChanged(focus: Boolean) {
        super.onWindowFocusChanged(focus)
        if (focus) signalVisible()
    }
    override fun onPause() {
        resumed = false
        HudVoiceTap.cancel()
        back.reset()
        // A transient resume/pause while Android is waking the display precedes actual capture.
        pending?.takeIf { it.activity === this && it.started && !it.keepOnPause() }?.owner?.cancel()
        super.onPause()
    }
}
