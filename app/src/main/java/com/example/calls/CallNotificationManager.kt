package com.example.calls

import android.Manifest
import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.IconCompat
import com.example.MainActivity
import com.example.R
import com.example.data.CallSession

class CallNotificationManager(private val context: Context) {
    private val appContext = context.applicationContext
    private val notificationManager = NotificationManagerCompat.from(appContext)

    fun ensureChannels() {
        val ringtoneUri = runCatching {
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        }.getOrNull()

        val incomingChannel = NotificationChannelCompat.Builder(
            INCOMING_CHANNEL_ID,
            NotificationManagerCompat.IMPORTANCE_HIGH
        )
            .setName(appContext.getString(R.string.call_channel_incoming_name))
            .setDescription(appContext.getString(R.string.call_channel_incoming_desc))
            .setVibrationEnabled(true)
            .setShowBadge(true)
            .apply {
                if (ringtoneUri != null) {
                    setSound(
                        ringtoneUri,
                        AudioAttributes.Builder()
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .setLegacyStreamType(AudioManager.STREAM_RING)
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                            .build()
                    )
                }
            }
            .build()

        val ongoingChannel = NotificationChannelCompat.Builder(
            ONGOING_CHANNEL_ID,
            NotificationManagerCompat.IMPORTANCE_LOW
        )
            .setName(appContext.getString(R.string.call_channel_ongoing_name))
            .setDescription(appContext.getString(R.string.call_channel_ongoing_desc))
            .setSound(null, null)
            .setVibrationEnabled(false)
            .build()

        val availabilityChannel = NotificationChannelCompat.Builder(
            AVAILABILITY_CHANNEL_ID,
            NotificationManagerCompat.IMPORTANCE_MIN
        )
            .setName(appContext.getString(R.string.call_channel_availability_name))
            .setDescription(appContext.getString(R.string.call_channel_availability_desc))
            .setSound(null, null)
            .setVibrationEnabled(false)
            .setShowBadge(false)
            .build()

        val messageSoundUri = runCatching {
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        }.getOrNull()

        val messagesChannel = NotificationChannelCompat.Builder(
            MESSAGES_CHANNEL_ID,
            NotificationManagerCompat.IMPORTANCE_HIGH
        )
            .setName(appContext.getString(R.string.message_channel_name))
            .setDescription(appContext.getString(R.string.message_channel_desc))
            .setVibrationEnabled(true)
            .setShowBadge(true)
            .apply {
                if (messageSoundUri != null) {
                    setSound(
                        messageSoundUri,
                        AudioAttributes.Builder()
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .setLegacyStreamType(AudioManager.STREAM_NOTIFICATION)
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                            .build()
                    )
                }
            }
            .build()

        runCatching {
            notificationManager.createNotificationChannel(incomingChannel)
            notificationManager.createNotificationChannel(ongoingChannel)
            notificationManager.createNotificationChannel(availabilityChannel)
            notificationManager.createNotificationChannel(messagesChannel)
        }
    }

    fun hasNotificationPermission(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun canUseFullScreenCallIntent(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true
        val sysNm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager
        return sysNm?.canUseFullScreenIntent() ?: true
    }

    fun showReconnectCallsPromptNotification() {
        ensureChannels()
        if (!hasNotificationPermission()) return
        val contentIntent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            appContext,
            REQUEST_RECONNECT,
            contentIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(appContext, AVAILABILITY_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_call_notification)
            .setContentTitle(appContext.getString(R.string.call_reconnect_prompt_title))
            .setContentText(appContext.getString(R.string.call_reconnect_prompt_text))
            .setAutoCancel(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(pendingIntent)
            .build()
        runCatching {
            notificationManager.notify(RECONNECT_NOTIFICATION_ID, notification)
        }
    }

    fun dismissReconnectCallsPromptNotification() {
        runCatching { notificationManager.cancel(RECONNECT_NOTIFICATION_ID) }
    }

    fun buildAvailabilityNotification(): Notification {
        ensureChannels()
        val contentIntent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val contentPendingIntent = PendingIntent.getActivity(
            appContext,
            REQUEST_AVAILABILITY,
            contentIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(appContext, AVAILABILITY_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_call_notification)
            .setContentTitle(appContext.getString(R.string.call_availability_notification_title))
            .setContentText(appContext.getString(R.string.call_availability_notification_text))
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(contentPendingIntent)
            .build()
    }

    fun showIncomingCallNotification(
        session: CallSession,
        callerAvatar: Bitmap? = null
    ) {
        ensureChannels()
        if (!hasNotificationPermission()) return

        val callerName = session.hostName.ifBlank { "PulseCast Caller" }
        val roomCode = session.roomCode.ifBlank { session.id }
        val caller = Person.Builder()
            .setName(callerName)
            .setImportant(true)
            .apply {
                if (callerAvatar != null) {
                    setIcon(IconCompat.createWithBitmap(callerAvatar))
                }
            }
            .build()

        val callSubtitle = when (session.callType) {
            "audio" -> appContext.getString(R.string.incoming_call_audio_label)
            "group" -> appContext.getString(R.string.incoming_call_group_label)
            else -> appContext.getString(R.string.incoming_call_video_label)
        }

        val fullScreenIntent = Intent(appContext, MainActivity::class.java).apply {
            action = CallActionReceiver.ACTION_SHOW_INCOMING_CALL
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(CallActionReceiver.EXTRA_ROOM_CODE, roomCode)
            putExtra(CallActionReceiver.EXTRA_CALLER_NAME, callerName)
            putExtra(CallActionReceiver.EXTRA_CALL_TYPE, session.callType)
            putExtra(CallActionReceiver.EXTRA_HOST_ID, session.hostId)
            putExtra(CallActionReceiver.EXTRA_CALL_ACTION, CallActionReceiver.ACTION_SHOW_INCOMING_CALL)
        }
        val contentPendingIntent = PendingIntent.getActivity(
            appContext,
            REQUEST_CONTENT,
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val answerIntent = Intent(appContext, MainActivity::class.java).apply {
            action = CallActionReceiver.ACTION_ANSWER_CALL
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(CallActionReceiver.EXTRA_ROOM_CODE, roomCode)
            putExtra(CallActionReceiver.EXTRA_CALLER_NAME, callerName)
            putExtra(CallActionReceiver.EXTRA_CALL_TYPE, session.callType)
            putExtra(CallActionReceiver.EXTRA_HOST_ID, session.hostId)
            putExtra(CallActionReceiver.EXTRA_CALL_ACTION, CallActionReceiver.ACTION_ANSWER_CALL)
        }
        val answerPendingIntent = PendingIntent.getActivity(
            appContext,
            REQUEST_ANSWER,
            answerIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val declineIntent = Intent(appContext, CallActionReceiver::class.java).apply {
            action = CallActionReceiver.ACTION_DECLINE_CALL
            putExtra(CallActionReceiver.EXTRA_ROOM_CODE, roomCode)
        }
        val declinePendingIntent = PendingIntent.getBroadcast(
            appContext,
            REQUEST_DECLINE,
            declineIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(appContext, INCOMING_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_call_notification)
            .setContentTitle(callerName)
            .setContentText("$callSubtitle · Room $roomCode")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setColor(0xFF00D68F.toInt())
            .setColorized(true)
            .setTimeoutAfter(45_000L)
            .setContentIntent(contentPendingIntent)
            .setFullScreenIntent(contentPendingIntent, true)
            .apply {
                if (callerAvatar != null) {
                    setLargeIcon(callerAvatar)
                }
            }
            .addPerson(caller)
            .setStyle(
                NotificationCompat.CallStyle.forIncomingCall(
                    caller,
                    declinePendingIntent,
                    answerPendingIntent
                )
            )
            .build()

        runCatching {
            notificationManager.notify(INCOMING_NOTIFICATION_ID, notification)
        }
    }

    fun showOngoingCallNotification(session: CallSession, peerDisplayName: String? = null) {
        ensureChannels()
        if (!hasNotificationPermission()) return

        val label = peerDisplayName?.takeIf { it.isNotBlank() }
            ?: session.participantNames?.firstOrNull { it.isNotBlank() && it != session.hostName }
            ?: session.hostName.ifBlank { "PulseCast Call" }
        val peer = Person.Builder()
            .setName(label)
            .setImportant(true)
            .build()

        val contentIntent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(CallActionReceiver.EXTRA_ROOM_CODE, session.roomCode)
        }
        val contentPendingIntent = PendingIntent.getActivity(
            appContext,
            REQUEST_ONGOING_CONTENT,
            contentIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val hangupIntent = Intent(appContext, CallActionReceiver::class.java).apply {
            action = CallActionReceiver.ACTION_HANGUP_CALL
            putExtra(CallActionReceiver.EXTRA_ROOM_CODE, session.roomCode)
        }
        val hangupPendingIntent = PendingIntent.getBroadcast(
            appContext,
            REQUEST_HANGUP,
            hangupIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(appContext, ONGOING_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_call_notification)
            .setContentTitle(label)
            .setContentText("Live ${session.callType} call · Room ${session.roomCode}")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(contentPendingIntent)
            .addPerson(peer)
            .setStyle(
                NotificationCompat.CallStyle.forOngoingCall(peer, hangupPendingIntent)
            )
            .build()

        runCatching {
            notificationManager.notify(ONGOING_NOTIFICATION_ID, notification)
        }
    }

    fun dismissIncomingCallNotification() {
        runCatching { notificationManager.cancel(INCOMING_NOTIFICATION_ID) }
    }

    fun dismissOngoingCallNotification() {
        runCatching { notificationManager.cancel(ONGOING_NOTIFICATION_ID) }
    }

    fun showIncomingMessageNotification(
        chatId: String,
        senderName: String,
        threadTitle: String,
        messageText: String,
        isGroup: Boolean = false,
        senderAvatar: Bitmap? = null,
        timestampMs: Long = System.currentTimeMillis(),
        silent: Boolean = false
    ) {
        ensureChannels()
        if (!hasNotificationPermission()) return

        val cleanSender = senderName.trim().ifBlank { appContext.getString(R.string.message_notification_fallback_sender) }
        val cleanPreview = messageText.trim().ifBlank { "Sent a new message" }
        val displayTitle = if (isGroup && threadTitle.isNotBlank()) {
            "$cleanSender · $threadTitle"
        } else {
            cleanSender
        }
        val notificationId = messageNotificationIdFor(chatId)
        val soundUri = if (silent) {
            null
        } else {
            runCatching { RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION) }.getOrNull()
        }

        val openChatIntent = Intent(appContext, MainActivity::class.java).apply {
            action = CallActionReceiver.ACTION_OPEN_CHAT
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(CallActionReceiver.EXTRA_CHAT_ID, chatId)
        }
        val openChatPendingIntent = PendingIntent.getActivity(
            appContext,
            notificationId,
            openChatIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val senderPerson = Person.Builder()
            .setName(cleanSender)
            .apply {
                if (senderAvatar != null) {
                    setIcon(IconCompat.createWithBitmap(senderAvatar))
                }
            }
            .build()

        val messagingStyle = NotificationCompat.MessagingStyle(senderPerson)
        if (isGroup && threadTitle.isNotBlank()) {
            messagingStyle.setConversationTitle(threadTitle)
            messagingStyle.setGroupConversation(true)
        }
        messagingStyle.addMessage(cleanPreview, timestampMs, senderPerson)

        val notification = NotificationCompat.Builder(appContext, MESSAGES_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(displayTitle)
            .setContentText(cleanPreview)
            .setStyle(messagingStyle)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)
            .setSilent(silent)
            .apply {
                if (!silent) {
                    setDefaults(NotificationCompat.DEFAULT_VIBRATE)
                }
                if (soundUri != null) {
                    setSound(soundUri)
                }
                if (senderAvatar != null) {
                    setLargeIcon(senderAvatar)
                }
            }
            .setContentIntent(openChatPendingIntent)
            .build()

        runCatching {
            notificationManager.notify(notificationId, notification)
        }
    }

    fun dismissMessageNotification(chatId: String) {
        if (chatId.isBlank()) return
        runCatching { notificationManager.cancel(messageNotificationIdFor(chatId)) }
    }

    companion object {
        const val INCOMING_CHANNEL_ID = "pulsecast_incoming_calls"
        const val ONGOING_CHANNEL_ID = "pulsecast_ongoing_calls"
        const val AVAILABILITY_CHANNEL_ID = "pulsecast_call_availability"
        const val MESSAGES_CHANNEL_ID = "pulsecast_incoming_messages"
        const val INCOMING_NOTIFICATION_ID = 4101
        const val ONGOING_NOTIFICATION_ID = 4102
        const val AVAILABILITY_NOTIFICATION_ID = 4104
        const val RECONNECT_NOTIFICATION_ID = 4105
        private const val MESSAGE_NOTIFICATION_BASE_ID = 5200
        private const val REQUEST_CONTENT = 1001
        private const val REQUEST_ANSWER = 1002
        private const val REQUEST_DECLINE = 1003
        private const val REQUEST_ONGOING_CONTENT = 1004
        private const val REQUEST_HANGUP = 1005
        private const val REQUEST_AVAILABILITY = 1007
        private const val REQUEST_RECONNECT = 1008

        fun messageNotificationIdFor(chatId: String): Int =
            MESSAGE_NOTIFICATION_BASE_ID + (chatId.hashCode() and 0x0FFF)
    }
}
