plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    sourceSets["main"].java.srcDir(rootProject.file("shared/src/main/kotlin"))
    namespace = "org.mochiapps.glasses.wearable"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.mochiapps.glasses.wearable"
        minSdk = 31
        targetSdk = 31
        testInstrumentationRunner = "android.test.InstrumentationTestRunner"
        versionCode = providers.gradleProperty("mochiVersionCode").get().toInt()
        versionName = providers.gradleProperty("mochiVersionName").get()
    }
    // The wearable APK targets Rokid firmware and is distributed directly via GitHub.
    lint { disable += "ExpiredTargetSdkVersion" }
    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    androidTestCompileOnly(files(android.sdkDirectory.resolve("platforms/android-35/optional/android.test.runner.jar"),
        android.sdkDirectory.resolve("platforms/android-35/optional/android.test.base.jar")))
    androidTestCompileOnly(libs.junit)
    testImplementation(libs.junit)
    constraints { implementation("androidx.collection:collection:1.4.4") }
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation("androidx.activity:activity:1.9.3")
    implementation(libs.androidx.camera.core)
    implementation(libs.androidx.camera.camera2)
    implementation(libs.androidx.camera.lifecycle)
    implementation(libs.kotlinx.coroutines.android)
    implementation("androidx.media3:media3-common:1.5.1")
}

// The license and third-party notices ship inside the app, as the Apache 2.0 components require.
val licenseAssets by tasks.registering(Copy::class) {
    from(rootProject.file("LICENSE"), rootProject.file("THIRD_PARTY_NOTICES.md"))
    into(layout.buildDirectory.dir("generated/licenseAssets/licenses"))
}
android.sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/licenseAssets"))
tasks.named("preBuild") { dependsOn(licenseAssets) }
