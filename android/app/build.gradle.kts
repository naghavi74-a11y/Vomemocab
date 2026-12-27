import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.vomemocab"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.vomemocab"
        minSdk = 24
        targetSdk = 36
        // Goes up only when something in this folder changes: the pages of the
        // app come from the internet and update themselves.
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "START", "\"https://naghavi74-a11y.github.io/Vomemocab/\"")
        buildConfigField("boolean", "PROBE", "false")
        manifestPlaceholders["clearText"] = "false"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "rules.pro")
        }
        // The same app for the tests: it takes its pages from the computer it is
        // connected to, and the tests may look into them.
        create("probe") {
            initWith(getByName("release"))
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += "release"
            buildConfigField("String", "START", "\"http://localhost:8098/\"")
            buildConfigField("boolean", "PROBE", "true")
            manifestPlaceholders["clearText"] = "true"
        }
    }

    buildFeatures { buildConfig = true }
    androidResources { localeFilters += listOf("en", "de") }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint {
        warningsAsErrors = false
        abortOnError = true
    }
}

kotlin { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }

dependencies {
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.webkit:webkit:1.14.0")
}
