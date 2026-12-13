plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "dev.dsh.mobile.core.tailnet"
    compileSdk = 35

    defaultConfig {
        minSdk = 26
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    // gomobile output published to local-maven; one ABI per build (see
    // tailnet-go/README).
    api("dev.dsh.tailnet:tailnet:1.0.0")
    implementation(libs.kotlinx.coroutines.android)

    testImplementation(libs.junit)
}
