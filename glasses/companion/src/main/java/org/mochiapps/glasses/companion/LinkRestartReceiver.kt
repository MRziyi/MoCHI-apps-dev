package org.mochiapps.glasses.companion

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Brings the glasses link back after the phone restarts or the app updates, when glasses were chosen. */
class LinkRestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val runtime = PhoneRuntime.get(context)
        if (runtime.allowLink) runtime.eyewear.resumeSelection()
    }
}
