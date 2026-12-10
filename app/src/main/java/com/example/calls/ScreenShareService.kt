package com.example.calls

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.example.MainActivity
import com.example.R
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

class ScreenShareService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            _isForegroundActive.value = false
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        CallNotificationManager(this).ensureChannels()

        val roomCode = intent?.getStringExtra(EXTRA_ROOM_CODE).orEmpty()
        val contentIntent = Intent(this, MainActivity::class.java).apply {
            this.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            if (roomCode.isNotBlank()) {
                putExtra(CallActionReceiver.EXTRA_ROOM_CODE, roomCode)
            }
        }
        val contentPendingIntent = PendingIntent.getActivity(
            this,
            REQUEST_CONTENT,
            contentIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val subtitle = if (roomCode.isNotBlank()) {
            getString(R.string.screen_share_notification_text_room, roomCode)
        } else {
            getString(R.string.screen_share_notification_text)
        }

        val notification = NotificationCompat.Builder(this, CallNotificationManager.ONGOING_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_call_notification)
            .setContentTitle(getString(R.string.screen_share_notification_title))
            .setContentText(subtitle)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(contentPendingIntent)
            .build()

        val foregroundType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
        } else {
            0
        }

        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, foregroundType)
        _isForegroundActive.value = true
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        _isForegroundActive.value = false
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    companion object {
        private const val NOTIFICATION_ID = 4103
        private const val REQUEST_CONTENT = 1006
        private const val ACTION_STOP = "com.example.calls.ACTION_STOP_SCREEN_SHARE"
        private const val EXTRA_ROOM_CODE = "extra_room_code"

        private val _isForegroundActive = MutableStateFlow(false)
        val isForegroundActive: StateFlow<Boolean> = _isForegroundActive.asStateFlow()

        suspend fun startAndAwaitForeground(context: Context, roomCode: String): Boolean {
            val intent = Intent(context, ScreenShareService::class.java).apply {
                putExtra(EXTRA_ROOM_CODE, roomCode)
            }
            val started = runCatching {
                ContextCompat.startForegroundService(context, intent)
                true
            }.getOrDefault(false)
            if (!started) return false
            return withTimeoutOrNull(2500L) {
                isForegroundActive.first { it }
                true
            } ?: false
        }

        fun stop(context: Context) {
            _isForegroundActive.value = false
            val intent = Intent(context, ScreenShareService::class.java)
            runCatching {
                context.stopService(intent)
            }
        }
    }
}
