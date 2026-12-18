package com.example

import android.app.Application
import com.example.security.configureAppCheck

class PulseCastApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        if (!BuildConfig.DEBUG) {
            configureAppCheck(this, null)
        }
    }
}
