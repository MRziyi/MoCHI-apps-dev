package org.mochiapps.glasses.companion

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ResultReceiver
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat

/** A system-selected accessibility shortcut. Leave the user's other app beneath the Guide HUD. */
class GuideShortcutActivity : ComponentActivity() {
    private val runtime by lazy { PhoneRuntime.get(this) }
    private var foreground = false
    private var dispatched = false
    private var requesting = false
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        requesting = false
        if (it.values.any { granted -> !granted }) openCompanion("Check microphone and camera access in Device mode.", "device mode")
        else window.decorView.post(::dispatchWhenReady)
    }

    override fun onPostResume() {
        super.onPostResume()
        foreground = true
        dispatchWhenReady()
    }

    override fun onPause() {
        foreground = false
        super.onPause()
    }

    private fun dispatchWhenReady() {
        if (!foreground || dispatched || requesting || isFinishing) return
        if (runtime.wizard.active) {
            openCompanion("Finish or leave the guided practice first.")
            return
        }
        if (!runtime.phoneOnly && !runtime.usingGlasses) {
            openCompanion("Connect your glasses to continue.", "glasses connection")
            return
        }
        if (runtime.phoneOnly && !Settings.canDrawOverlays(this)) {
            openCompanion("Allow the Guide card above other apps in Device mode.", "device mode")
            return
        }
        val needed = if (runtime.phoneOnly) arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA)
            else arrayOf(Manifest.permission.RECORD_AUDIO)
        if (needed.any { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }) {
            requesting = true
            permissions.launch(needed)
            return
        }
        dispatched = true
        val started = object : ResultReceiver(Handler(Looper.getMainLooper())) {
            override fun onReceiveResult(resultCode: Int, data: Bundle?) {
                if (isDestroyed || isFinishing) return
                if (resultCode == RESULT_OK) finish()
                else openCompanion("Open Device mode to check your Guide controls.", "device mode")
            }
        }
        try {
            ContextCompat.startForegroundService(this, Intent(this, PhoneHudService::class.java)
                .setAction(PhoneHudService.TALK).putExtra(PhoneHudService.REPLY, started))
        } catch (_: IllegalStateException) {
            openCompanion("Open MoCHI Glasses to start the microphone.")
        } catch (_: SecurityException) {
            openCompanion("Check microphone access in Device mode.", "device mode")
        }
    }

    private fun openCompanion(message: String, page: String? = null) {
        dispatched = true
        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
        if (page != null) runtime.pendingPage = page
        startActivity(Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }
}
