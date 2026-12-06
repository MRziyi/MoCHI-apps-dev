import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
}

val localProps = Properties().apply {
    rootProject.file("local.properties").takeIf { it.isFile }?.inputStream()?.use { load(it) }
}

android {
    namespace = "org.mochiapps.glasses.phone"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.mochiapps.glasses.phone"
        minSdk = 29
        targetSdk = 34
        val callbackHost = (project.findProperty("sigchiCallbackHost") as String?) ?: localProps.getProperty("sigchiCallbackHost","")
        val clientId = (project.findProperty("sigchiClientId") as String?) ?: localProps.getProperty("sigchiClientId","")
        manifestPlaceholders["sigchiHost"] = callbackHost.ifBlank { "unconfigured.invalid" }
        resValue("bool","sigchi_auth_enabled",(callbackHost.isNotBlank() && clientId.isNotBlank()).toString())
        versionCode = providers.gradleProperty("mochiVersionCode").get().toInt()
        versionName = providers.gradleProperty("mochiVersionName").get()
    }
}

dependencies { implementation(project(":companion")) }
