package org.mochiapps.glasses.wearable

import android.app.Application
import androidx.camera.camera2.Camera2Config
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraXConfig

/** The eyepiece exposes one outward-facing camera. Its firmware also advertises a missing front lens. */
class GuideApplication : Application(), CameraXConfig.Provider {
    override fun getCameraXConfig(): CameraXConfig = CameraXConfig.Builder.fromConfig(Camera2Config.defaultConfig())
        .setAvailableCamerasLimiter(CameraSelector.DEFAULT_BACK_CAMERA)
        .build()
}
