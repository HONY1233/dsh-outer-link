pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    // The Flutter Gradle plugin contributes its engine Maven repository.
    repositoriesMode.set(RepositoriesMode.PREFER_SETTINGS)
    repositories {
        google()
        mavenCentral()
        // Prebuilt gomobile AAR, published as a module so AGP can bundle it
        // into lint models and release AARs.
        maven { url = uri(rootDir.resolve("local-maven")) }
        // Flutter engine artifacts; the Gradle plugin tries to add this at the
        // project level, which settings-level repository locking would reject.
        maven {
            url = uri(
                (System.getenv("FLUTTER_STORAGE_BASE_URL") ?: "https://storage.googleapis.com") +
                    "/download.flutter.io",
            )
        }
    }
}

rootProject.name = "DSHMobile"
include(":app")
include(":core:model")
include(":core:net")
include(":core:tailnet")
include(":core:design")
include(":engine")

// Flutter add-to-app: the module's Android sources are built as :flutter and
// the app depends on it. The Compose activity remains the fallback launcher.
apply(from = "../flutter_ui/.android/include_flutter.groovy")
