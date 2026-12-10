package com.example.security

import android.app.Application
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class AppCheckHelperTest {

    @Test
    fun configureAppCheck_persistsDebugTokenSynchronouslyAndInstallsProvider() {
        val context = ApplicationProvider.getApplicationContext<Context>().applicationContext as Application
        if (FirebaseApp.getApps(context).isEmpty()) {
            FirebaseApp.initializeApp(
                context,
                FirebaseOptions.Builder()
                    .setApplicationId("1:210855174891:android:b1eee3bc037c0eeb75d4ae")
                    .setApiKey("AIzaSyTestDummyKeyForRobolectric123456")
                    .setProjectId("gen-lang-client-0094828632")
                    .build()
            )
        }
        val app = FirebaseApp.getApps(context).first()
        val sampleToken = "debug-token-1234-5678"
        val intent = Intent().putExtra("FIREBASE_APPCHECK_DEBUG_TOKEN", sampleToken)

        configureAppCheck(context, intent)

        val prefs = context.getSharedPreferences(
            "com.google.firebase.appcheck.debug.store.${app.persistenceKey}",
            Context.MODE_PRIVATE
        )
        assertTrue(prefs.contains("com.google.firebase.appcheck.debug.DEBUG_SECRET"))
        assertEquals(sampleToken, prefs.getString("com.google.firebase.appcheck.debug.DEBUG_SECRET", null))
    }
}
