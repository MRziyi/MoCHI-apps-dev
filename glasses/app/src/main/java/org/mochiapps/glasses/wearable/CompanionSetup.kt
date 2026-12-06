package org.mochiapps.glasses.wearable

import org.mochiapps.glasses.shared.HudCardView

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts

/** Configure a wearer-approved background session. */
class CompanionSetup : ComponentActivity() {
    private val setupVoice by lazy { SetupVoice(this) }
    private var screenLines:List<String> = emptyList()
    private var spoken=false
    private fun announceScreen() {
        if(!hasWindowFocus() || spoken || screenLines.isEmpty())return
        spoken=true
        if(CompanionService.describeSetup?.invoke(screenLines)!=true) setupVoice.speak(screenLines)
    }
    override fun onWindowFocusChanged(hasFocus:Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if(hasFocus) announceScreen() else {spoken=false;setupVoice.stop();CompanionService.leaveSetup?.invoke()}
    }
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (CompanionService.active && granted[Manifest.permission.RECORD_AUDIO] == true)
            startForegroundService(Intent(this, CompanionService::class.java))
        render()
    }
    private val advertise = registerForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) discoverable() }
    private fun discoverable() {
        if (checkSelfPermission(Manifest.permission.BLUETOOTH_ADVERTISE) != PackageManager.PERMISSION_GRANTED) {
            advertise.launch(Manifest.permission.BLUETOOTH_ADVERTISE); return
        }
        val intent = Intent(android.bluetooth.BluetoothAdapter.ACTION_REQUEST_DISCOVERABLE)
            .putExtra(android.bluetooth.BluetoothAdapter.EXTRA_DISCOVERABLE_DURATION, 120)
        if (intent.resolveActivity(packageManager) != null) startActivity(intent)
        else startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
    }
    override fun onCreate(state: Bundle?) { super.onCreate(state) }
    override fun onResume() {
        super.onResume()
        findViewById<android.view.View>(android.R.id.content).visibility=android.view.View.VISIBLE
        spoken=false
        render()
        if (!CompanionService.active && getSharedPreferences("companion_link", MODE_PRIVATE).contains("phone")) {
            startForegroundService(Intent(this, CompanionService::class.java))
            window.decorView.postDelayed({ if (hasWindowFocus() && CompanionService.active) render() },300)
        }
    }
    // Once companion mode runs, leaving this screen ends its task: a task left behind makes Rokid close the whole app.
    override fun onStop() {
        super.onStop()
        if (CompanionService.active && !isChangingConfigurations && !isFinishing) finishAndRemoveTask()
    }
    override fun onPause() {
        if(GuideInputActivity.ownsKeys || PreviewActivity.openingOrActive)
            findViewById<android.view.View>(android.R.id.content).visibility=android.view.View.INVISIBLE
        setupVoice.stop()
        CompanionService.leaveSetup?.invoke()
        super.onPause()
    }

    @SuppressLint("MissingPermission")
    private fun render() {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(16, 24, 16, 24) }
        setContentView(ScrollView(this).apply { addView(box) })
        val lines=mutableListOf("Companion mode")
        fun label(text: String) { lines.add(text);box.addView(TextView(this).apply { this.text = text; textSize = 19f }) }
        fun button(text: String, click: () -> Unit) { lines.add(text);box.addView(Button(this).apply { this.text = text; setOnClickListener { setupVoice.stop();click() } }) }
        box.addView(HudCardView(this).apply {
            display("Companion mode",gestures=listOf(
                HudCardView.GestureHint(HudCardView.Gesture.HOLD,"Open Guide"),
                HudCardView.GestureHint(HudCardView.Gesture.TAP,"Talk / send")))
        })
        val power = getSystemService(android.os.PowerManager::class.java)
        if (getSystemService(android.app.ActivityManager::class.java).isBackgroundRestricted && !power.isIgnoringBatteryOptimizations(packageName)) {
            label("The system may stop the HUD after you leave this screen.")
            button("Allow background HUD") {
                val request = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
                if (request.resolveActivity(packageManager) != null) startActivity(request)
                else startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            }
        }
        if (CompanionService.active) {
            label("Available to your selected phone. You can return to Home.")
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED) {
                button("Talk to Guide") { startService(Intent(this, CompanionService::class.java).setAction("talk")) }
            } else button("Enable voice shortcut") {
                permissions.launch(arrayOf(Manifest.permission.RECORD_AUDIO))
            }
            button("Stop companion mode") { getSharedPreferences("companion_link", MODE_PRIVATE).edit().remove("phone").apply(); stopService(Intent(this, CompanionService::class.java)); box.postDelayed(::render, 300) }
        } else {
            val required = arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.CAMERA)
            when {
                required.any { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED } ->
                    button("Allow Bluetooth and camera") { permissions.launch(required) }
                !Settings.canDrawOverlays(this) -> button("Allow cards over other apps") {
                    startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
                }
                else -> {
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED)
                        button("Enable voice shortcut") { permissions.launch(arrayOf(Manifest.permission.RECORD_AUDIO)) }
                    button("Pair a new phone", ::discoverable)
                    // The phone's last hands-free setting decides how a conversation continues after the hold.
                    lines.add(if (getSharedPreferences("companion_link", MODE_PRIVATE).getBoolean("hands_free", true))
                        "Hold with two fingers to open Guide, then just speak. Pause to send."
                        else "Hold with two fingers to open Guide. Tap with two fingers to talk or send.")
                    label("Select the phone allowed to request images and show cards until you stop companion mode.")
                    val devices = getSystemService(BluetoothManager::class.java).adapter?.bondedDevices.orEmpty()
                    if (devices.isEmpty()) label("Pair your phone in Bluetooth settings first.")
                    devices.sortedBy { it.name ?: it.address }.filter { it.type != android.bluetooth.BluetoothDevice.DEVICE_TYPE_LE }.forEach { device ->
                        button("${device.name ?: "Phone"} · ${device.address.takeLast(5)}") {
                            startForegroundService(Intent(this, CompanionService::class.java).putExtra("phone", device.address))
                            finish()
                        }
                    }
                }
            }
        }
        button("Display capture permission") { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        if (!HudKeyService.connected) button("Enable system Back pass-through") { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        button(if (HudDisplayService.enabled(this)) "Display sleep settings" else "Enable automatic display sleep") {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
        if(lines!=screenLines){ screenLines=lines.toList();spoken=false };announceScreen()
    }
}
