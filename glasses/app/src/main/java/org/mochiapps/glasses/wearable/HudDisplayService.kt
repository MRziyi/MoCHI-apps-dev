package org.mochiapps.glasses.wearable

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.accessibilityservice.AccessibilityServiceInfo
import androidx.core.content.ContextCompat

/** Wearer-enabled system display action without key filtering or window access. */
class HudDisplayService : AccessibilityService() {
    companion object {
        private const val SLEEP = "org.mochiapps.glasses.wearable.action.SLEEP_DISPLAY"

        internal fun enabled(context: Context): Boolean =
            context.getSystemService(AccessibilityManager::class.java)
                .getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
                .any { it.resolveInfo.serviceInfo.name == HudDisplayService::class.java.name }

        internal fun sleep(context: Context, completed: (Boolean) -> Unit) {
            val result = object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) = completed(resultCode == Activity.RESULT_OK)
            }
            context.sendOrderedBroadcast(Intent(SLEEP).setPackage(context.packageName), null,
                result, null, Activity.RESULT_CANCELED, null, null)
        }
    }

    private var registered = false
    private val requests = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == SLEEP && isOrderedBroadcast) {
                if (performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)) resultCode = Activity.RESULT_OK
            }
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        if (!registered) {
            ContextCompat.registerReceiver(this, requests, IntentFilter(SLEEP), ContextCompat.RECEIVER_NOT_EXPORTED)
            registered = true
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit
    override fun onDestroy() {
        if (registered) unregisterReceiver(requests)
        super.onDestroy()
    }
}
