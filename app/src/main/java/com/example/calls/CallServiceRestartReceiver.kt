package com.example.calls

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.example.security.configureAppCheck
import com.google.firebase.auth.FirebaseAuth

/**
 * Keeps [IncomingCallListenerService] active when the user swipes the app away from Recents,
 * after an app update, or after a device reboot while signed in with call alerts enabled.
 */
class CallServiceRestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action.orEmpty()
        val isSupportedAction = action == ACTION_RESTART_CALL_LISTENER ||
            action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED
        if (!isSupportedAction) return

        configureAppCheck(context, intent)
        val signedIn = FirebaseAuth.getInstance().currentUser != null ||
            CallIncomingCoordinator.getPersistedSignedInUid(context) != null
        val alertsEnabled = CallIncomingCoordinator.isPersistedAlertsEnabled(context)

        if (signedIn && alertsEnabled) {
            val started = IncomingCallListenerService.start(context)
            if (!started) {
                // On Android 15+ if OS restricts launching FGS directly from BOOT_COMPLETED,
                // show a quiet tap-to-reconnect prompt so users never miss calls silently.
                CallNotificationManager(context).showReconnectCallsPromptNotification()
            }
        }
    }

    companion object {
        const val ACTION_RESTART_CALL_LISTENER = "com.example.calls.ACTION_RESTART_CALL_LISTENER"
    }
}
