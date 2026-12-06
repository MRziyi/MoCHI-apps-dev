package org.mochiapps.glasses.companion

import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder

/** Keeps the selected bonded connection and command receiver alive when the phone is locked. */
class PhoneLinkService : Service() {
    companion object {
        private var foreground:PhoneLinkService?=null
        fun stopIfRunning() { foreground?.stopSelf() }
    }

    override fun onCreate() {
        super.onCreate()
        val channel = "paired_guide"
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(channel,"Glasses connection",NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this,0,Intent(this, MainActivity::class.java),PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this,1,Intent(this,PhoneLinkService::class.java).setAction("disconnect"),PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this,channel).setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentTitle("MoCHI Glasses").setContentText("Glasses connection active · two-finger hold to talk")
            .setContentIntent(open).addAction(android.R.drawable.ic_delete,"Disconnect",stop).setOngoing(true).build()
        startForeground(54,notification,ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        foreground=this
    }

    override fun onDestroy() {
        if(foreground===this) foreground=null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val runtime=PhoneRuntime.get(this)
        if(!runtime.allowLink) { stopSelfResult(startId);return START_NOT_STICKY }
        if(intent?.action=="disconnect") {
            runtime.eyewear.disconnect();stopSelfResult(startId);return START_NOT_STICKY
        }
        if (!runtime.eyewear.restore()) { stopSelf(); return START_NOT_STICKY }
        return START_STICKY
    }
}
