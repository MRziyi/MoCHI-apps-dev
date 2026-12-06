package org.mochiapps.glasses.companion

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.PixelFormat
import android.os.*
import android.provider.Settings
import android.view.*
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.runtime.snapshots.ObserverHandle
import java.util.concurrent.atomic.AtomicBoolean
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.*
import org.mochiapps.glasses.shared.HudCardView
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlin.math.roundToInt

internal data class PhoneCard(val title:String="MoCHI Glasses", val body:String="", val ticket:String="", val checked:Boolean=false, val tip:String="", val thumbnail:android.graphics.Bitmap?=null)

class PhoneHudService : Service(), LifecycleOwner {
    private val registry=LifecycleRegistry(this)
    override val lifecycle:Lifecycle get()=registry
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.Main.immediate)
    private val runtime by lazy { PhoneRuntime.get(this) }
    private val wm by lazy { getSystemService(WindowManager::class.java) }
    private var card:HudCardView?=null
    private var camera:HandsetCamera?=null
    private var actionTicket: String? = null
    private var stopAfterVoice: Job? = null
    private var controls:PhoneHudControls?=null
    private fun dp(n:Int)=(resources.displayMetrics.density*n).roundToInt()

    companion object {
        private var foreground:PhoneHudService?=null
        fun stopIfRunning() { foreground?.stopSelf() }
        const val TALK = "org.mochiapps.glasses.phone.TALK_FROM_SHORTCUT"
        const val REPLY = "started"
        fun permitted(ctx:Context)=listOf(Manifest.permission.CAMERA,Manifest.permission.RECORD_AUDIO).all {
            ctx.checkSelfPermission(it)==PackageManager.PERMISSION_GRANTED
        }
    }
    private val main = Handler(Looper.getMainLooper())
    private val pendingChanges = AtomicBoolean()
    private val flushChanges = Runnable { pendingChanges.set(false); Snapshot.sendApplyNotifications() }
    private var snapshotObserver: ObserverHandle? = null

    override fun onCreate() {
        super.onCreate()
        registry.currentState = Lifecycle.State.CREATED
        // A cold hardware shortcut can start this native HUD before any Compose window exists.
        snapshotObserver = Snapshot.registerGlobalWriteObserver {
            if (pendingChanges.compareAndSet(false, true)) main.post(flushChanges)
        }
    }
    override fun onBind(intent:Intent?):IBinder?=null
    override fun onStartCommand(intent:Intent?, flags:Int, startId:Int):Int {
        val shortcut = intent?.action == TALK
        @Suppress("DEPRECATION")
        val reply = intent?.getParcelableExtra<ResultReceiver>(REPLY)
        val phoneMode = runtime.phoneOnly
        val ready = if (phoneMode) permitted(this) else
            checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!ready) {
            reply?.send(Activity.RESULT_CANCELED, null)
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("phone_hud", "Phone controls", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE)
        val talk = PendingIntent.getActivity(this, 1, Intent(this, GuideShortcutActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, "phone_hud").setContentTitle("MoCHI Glasses phone controls")
            .setContentText(if (phoneMode) "Phone-only mode" else "Using the phone microphone")
            .setContentIntent(open).setSmallIcon(android.R.drawable.ic_menu_compass).setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Talk to Guide", talk).build()).build()
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                val type = if (phoneMode) ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                    else ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                startForeground(56, notification, type)
            } else startForeground(56, notification)
        } catch (_: SecurityException) {
            reply?.send(Activity.RESULT_CANCELED, null)
            stopSelf(startId)
            return START_NOT_STICKY
        }
        foreground=this
        if(!phoneMode && !(shortcut && runtime.usingGlasses)) {
            reply?.send(Activity.RESULT_CANCELED,null);stopSelfResult(startId);return START_NOT_STICKY
        }
        stopAfterVoice?.cancel()
        if (!phoneMode) {
            runtime.shortcutMic = true
            runtime.hudTalk()
            reply?.send(Activity.RESULT_OK, null)
            stopAfterVoice = scope.launch {
                snapshotFlow { runtime.phase }.first { it == MicPhase.Idle || it == MicPhase.Transcribing }
                runtime.shortcutMic = false
                stopSelfResult(startId)
            }
            return START_NOT_STICKY
        }
        if(camera==null) {
            registry.currentState=Lifecycle.State.STARTED
            camera=HandsetCamera(this,this);runtime.handset=camera;runtime.restoreDeviceCard()
            scope.launch {
                snapshotFlow { visibleCard() }.collectLatest { update(it) }
            }
        } else update(visibleCard())
        if (shortcut) runtime.hudTalk()
        reply?.send(Activity.RESULT_OK, null)
        return START_NOT_STICKY
    }
    private fun visibleCard(): PhoneCard? {
        if (runtime.phoneAppVisible || !Settings.canDrawOverlays(this)) return null
        return runtime.visiblePhoneCard
    }

    private fun update(state: PhoneCard?) {
        if (state == null) removeCard() else display(state)
    }

    private fun display(state: PhoneCard) {
        val controller = controls ?: PhoneHudControls(this, runtime).also { controls = it }
        val view = controller.view
        controller.update(state)
        val width = minOf(dp(PhoneHudControls.WIDTH_DP), (resources.displayMetrics.widthPixels - dp(24)).coerceAtLeast(1))
        val params=WindowManager.LayoutParams(width,
            WindowManager.LayoutParams.WRAP_CONTENT,WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,PixelFormat.TRANSLUCENT).apply {
                gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
                y = dp(PhoneHudControls.BOTTOM_DP)
                title = "MoCHI Glasses phone HUD"
            }
        if(card==null) {
            try {
                wm.addView(view,params); card=view
            } catch(_:WindowManager.BadTokenException) {} catch(_:SecurityException) {}
        } else wm.updateViewLayout(view,params)
        if (actionTicket != state.ticket) {
            actionTicket = state.ticket
            view.sendAccessibilityEvent(android.view.accessibility.AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
        }
    }
    private fun removeCard() {
        card?.let { it.animate().withEndAction(null).cancel();if(it.isAttachedToWindow) wm.removeViewImmediate(it) }
        card=null; controls=null;actionTicket=null
    }
    override fun onDestroy() {
        if(foreground===this) foreground=null
        snapshotObserver?.dispose()
        main.removeCallbacks(flushChanges)
        scope.cancel();removeCard()
        if (runtime.shortcutMic && runtime.phase in setOf(MicPhase.Starting, MicPhase.Recording)) runtime.cancelVoice()
        runtime.shortcutMic = false
        if(camera!=null && runtime.handset===camera) {
            runtime.handset=null
            if(runtime.phoneOnly) {runtime.cancelVoice();runtime.stopPhonePreview();runtime.deviceUnavailable()}
        }
        camera?.close();registry.currentState=Lifecycle.State.DESTROYED
        super.onDestroy()
    }
}
