package dev.dsh.mobile

import android.app.Application

/** Application entry; the manual object graph is created lazily on first use. */
class DshApp : Application() {
    val container: AppContainer by lazy { AppContainer(this) }
}
