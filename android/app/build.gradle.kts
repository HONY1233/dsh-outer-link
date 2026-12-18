import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// Production signing is supplied outside the repository: either
// android/keystore.properties or DSH_RELEASE_* environment variables.
// Without it assembleRelease still produces an unsigned APK for smoke tests.
val keystoreProperties = Properties().apply {
    val file = rootProject.file("keystore.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

fun releaseSecret(property: String, env: String): String? =
    System.getenv(env)?.takeIf { it.isNotBlank() }
        ?: keystoreProperties.getProperty(property)?.takeIf { it.isNotBlank() }

val releaseStoreFile = releaseSecret("storeFile", "DSH_RELEASE_STORE_FILE")
val releaseStorePassword = releaseSecret("storePassword", "DSH_RELEASE_STORE_PASSWORD")
val releaseKeyAlias = releaseSecret("keyAlias", "DSH_RELEASE_KEY_ALIAS")
val releaseKeyPassword = releaseSecret("keyPassword", "DSH_RELEASE_KEY_PASSWORD")
val releaseSigningReady =
    releaseStoreFile != null &&
        releaseStorePassword != null &&
        releaseKeyAlias != null &&
        releaseKeyPassword != null

android {
    namespace = "dev.dsh.mobile"
    compileSdk = 36
    // Needed so AGP strips the release Flutter engine's debug symbols.
    ndkVersion = "28.2.13676358"

    defaultConfig {
        applicationId = "dev.dsh.mobile"
        minSdk = 26
        targetSdk = 36
        versionCode = 12
        versionName = "0.5.6"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        if (releaseSigningReady) {
            create("release") {
                storeFile = rootProject.file(releaseStoreFile!!)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
                // minSdk 26: v2 is enough to install, v3 adds key-rotation
                // metadata for future releases.
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        debug {
            // The WSL emulator is x86_64. Override with -PdshDebugAbi=arm64-v8a
            // when installing the debug build on a physical phone.
            ndk {
                abiFilters += listOf(
                    (project.findProperty("dshDebugAbi") as String?) ?: "x86_64",
                )
            }
        }
        release {
            signingConfig = if (releaseSigningReady) signingConfigs.getByName("release") else null
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            ndk {
                abiFilters += listOf("arm64-v8a")
            }
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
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

// Flutter 3.50's Gradle plugin does not register its generated assets under the
// host's older AGP 8.7 variant API, so the debug APK would boot with no Dart
// isolate. Copy the assets explicitly until the host moves to AGP 9.
val flutterAssetsRoot = rootProject.projectDir.resolve(
    "../flutter_ui/.android/Flutter/build/intermediates/flutter",
)
listOf("debug", "release").forEach { variant ->
    val cap = variant.replaceFirstChar { it.uppercase() }
    android.sourceSets.getByName(variant).assets.srcDir(
        layout.buildDirectory.dir("generated/flutterAssets/$variant"),
    )
    val sync = tasks.register<Sync>("syncFlutterAssets$cap") {
        from(flutterAssetsRoot.resolve(variant)) {
            include("flutter_assets/**")
        }
        into(layout.buildDirectory.dir("generated/flutterAssets/$variant"))
        dependsOn(":flutter:compileFlutterBuild$cap")
    }
    tasks.matching { it.name == "merge${cap}Assets" }.configureEach {
        dependsOn(sync)
    }
    // Lint models also read the merged assets; make the generated directory an
    // explicit dependency so release's lintVital does not race the Sync task.
    tasks.matching {
        it.name.contains(cap) && it.name.contains("lint", ignoreCase = true)
    }.configureEach {
        dependsOn(sync)
    }
}

// AGPL §6 / third-party attribution: keep the root legal files as the single
// source of truth and copy them into the APK's assets on every build.
val syncLegalAssets = tasks.register<Sync>("syncLegalAssets") {
    from(rootProject.file("LICENSE")) { into("legal") }
    from(rootProject.projectDir.resolve("../THIRD_PARTY_NOTICES.md")) { into("legal") }
    from(rootProject.projectDir.resolve("engine/LICENSE.node.txt")) {
        into("legal")
        rename { "LICENSE.node.txt" }
    }
    into(layout.buildDirectory.dir("generated/legalAssets"))
}
android.sourceSets.getByName("main").assets.srcDir(
    layout.buildDirectory.dir("generated/legalAssets"),
)
tasks.matching { it.name.startsWith("merge") && it.name.endsWith("Assets") }
    .configureEach { dependsOn(syncLegalAssets) }
tasks.matching { it.name.contains("lint", ignoreCase = true) }
    .configureEach { dependsOn(syncLegalAssets) }

dependencies {
    implementation(project(":core:model"))
    implementation(project(":core:net"))
    implementation(project(":core:tailnet"))
    implementation(project(":core:design"))
    implementation(project(":engine"))
    implementation(project(":flutter"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.core)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.okhttp)
    implementation(libs.androidx.camera.core)
    implementation(libs.androidx.camera.camera2)
    implementation(libs.androidx.camera.lifecycle)
    implementation(libs.androidx.camera.view)
    implementation(libs.zxing.core)

    debugImplementation(libs.androidx.compose.ui.tooling)
    testImplementation(libs.junit)

    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
}
