import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/** Where the key is and its passwords. Not in the repository: without it, only the debug build can be made. */
val signing = Properties().apply { rootProject.file("signing.properties").takeIf { it.exists() }?.inputStream()?.use(::load) }

android {
    namespace = "net.scottmartin.maps"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    defaultConfig {
        applicationId = "net.scottmartin.maps"
        minSdk = 29
        targetSdk = 36
        // Counted up by the workflow that makes the releases. Android refuses an update with a lower one.
        versionCode = (findProperty("build") as String?)?.toInt() ?: 1
        versionName = "0.$versionCode"
        buildConfigField("String", "SITE", "\"https://maps.scottmartin.net/\"")
    }
    signingConfigs {
        if (signing.isNotEmpty()) create("own") {
            storeFile = file(signing.getProperty("file"))
            storePassword = signing.getProperty("password")
            keyAlias = signing.getProperty("alias")
            keyPassword = signing.getProperty("password")
        }
    }
    buildTypes {
        release { signingConfig = signingConfigs.findByName("own") }
        debug {
            // Beside the real one, and with the page from this computer: adb reverse tcp:5180 tcp:5180. Another one with -Psite=...
            applicationIdSuffix = ".debug"
            buildConfigField("String", "SITE", "\"${findProperty("site") ?: "http://localhost:5180/"}\"")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
}
kotlin { compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17 } }

dependencies {
    implementation("androidx.activity:activity-ktx:1.11.0")
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.webkit:webkit:1.14.0")
}
