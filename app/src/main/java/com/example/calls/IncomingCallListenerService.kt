package com.example.calls

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.example.R
import com.example.data.CallSession
import com.example.data.UserAccount
import com.example.security.configureAppCheck
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

/**
 * Foreground availability service that keeps listening to Firestore incoming call sessions
 * even when [com.example.MainActivity] is closed, minimized, or the device screen is locked.
 */
class IncomingCallListenerService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private lateinit var notificationManager: CallNotificationManager
    private lateinit var ringtoneController: CallRingtoneController
    private val auth by lazy { FirebaseAuth.getInstance() }
    private val db by lazy { FirebaseFirestore.getInstance(getString(R.string.firestore_database_id)) }

    private var activeUid: String? = null
    private var accountListener: ListenerRegistration? = null
    private var callsListener: ListenerRegistration? = null
    private var authGraceJob: Job? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var pushCallAlertsEnabled: Boolean = true
    private var lastClaimedRoomCode: String? = null

    private val authStateListener = FirebaseAuth.AuthStateListener { firebaseAuth ->
        val nextUid = firebaseAuth.currentUser?.uid
        if (nextUid != null) {
            authGraceJob?.cancel()
            authGraceJob = null
            CallIncomingCoordinator.setSessionPrefs(this, nextUid, pushCallAlertsEnabled)
            if (nextUid != activeUid) {
                bindListenersForUser(nextUid)
            }
        } else if (!CallIncomingCoordinator.isPersistedAlertsEnabled(this)) {
            stopListeningAndShutdown()
        }
    }

    override fun onCreate() {
        super.onCreate()
        configureAppCheck(applicationContext, null)
        CallIncomingCoordinator.isBackgroundServiceRunning = true
        notificationManager = CallNotificationManager(this)
        ringtoneController = CallRingtoneController(this)
        auth.addAuthStateListener(authStateListener)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            CallIncomingCoordinator.setSessionPrefs(this, null, false)
            stopListeningAndShutdown()
            return START_NOT_STICKY
        }

        val foregroundType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
        } else {
            0
        }

        runCatching {
            ServiceCompat.startForeground(
                this,
                CallNotificationManager.AVAILABILITY_NOTIFICATION_ID,
                notificationManager.buildAvailabilityNotification(),
                foregroundType
            )
        }.onFailure { err ->
            Log.w(TAG, "Unable to enter foreground for call listener: ${err.message}")
            stopSelf()
            return START_NOT_STICKY
        }

        notificationManager.dismissReconnectCallsPromptNotification()

        val currentUid = auth.currentUser?.uid
        if (!currentUid.isNullOrBlank()) {
            authGraceJob?.cancel()
            authGraceJob = null
            CallIncomingCoordinator.setSessionPrefs(this, currentUid, pushCallAlertsEnabled)
            bindListenersForUser(currentUid)
            return START_STICKY
        }

        // Wait briefly on START_STICKY restarts while FirebaseAuth restores session from disk
        // instead of prematurely killing the background listener.
        if (CallIncomingCoordinator.isPersistedAlertsEnabled(this)) {
            scheduleAuthGraceTimeout()
            return START_STICKY
        }

        stopListeningAndShutdown()
        return START_NOT_STICKY
    }

    private fun scheduleAuthGraceTimeout() {
        if (authGraceJob?.isActive == true) return
        authGraceJob = serviceScope.launch {
            delay(12_000L)
            if (auth.currentUser == null) {
                stopListeningAndShutdown()
            }
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        val shouldKeepListening = pushCallAlertsEnabled &&
            (auth.currentUser != null || CallIncomingCoordinator.isPersistedAlertsEnabled(this))
        if (!shouldKeepListening) return

        // Schedule a quick restart so swiping PulseCast out of Recents does not drop incoming call listening.
        val restartIntent = Intent(applicationContext, CallServiceRestartReceiver::class.java).apply {
            action = CallServiceRestartReceiver.ACTION_RESTART_CALL_LISTENER
        }
        val pendingIntent = PendingIntent.getBroadcast(
            applicationContext,
            REQUEST_RESTART,
            restartIntent,
            PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
        )
        runCatching {
            val alarmManager = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            alarmManager?.setAndAllowWhileIdle(
                AlarmManager.ELAPSED_REALTIME_WAKEUP,
                SystemClock.elapsedRealtime() + 800L,
                pendingIntent
            )
        }
    }

    private fun bindListenersForUser(uid: String) {
        if (activeUid == uid && callsListener != null) return
        clearFirestoreListeners()
        activeUid = uid

        accountListener = db.collection("users").document(uid)
            .addSnapshotListener { snapshot, error ->
                if (error != null || snapshot == null || !snapshot.exists()) return@addSnapshotListener
                val account = runCatching { snapshot.toObject(UserAccount::class.java) }.getOrNull()
                if (account != null) {
                    pushCallAlertsEnabled = account.pushCallAlerts
                    CallIncomingCoordinator.setSessionPrefs(this, uid, pushCallAlertsEnabled)
                    val serverMs = (account.lastActiveAt ?: account.updatedAt)?.toDate()?.time
                    CallIncomingCoordinator.updateServerClockOffset(serverMs)
                    if (!pushCallAlertsEnabled) {
                        silenceIncomingCall()
                        stopListeningAndShutdown()
                    }
                }
            }

        callsListener = db.collection("call_sessions")
            .whereArrayContains("participantIds", uid)
            .addSnapshotListener { snapshot, error ->
                if (error != null || snapshot == null) return@addSnapshotListener
                val sessions = snapshot.documents.mapNotNull { doc ->
                    runCatching {
                        doc.toObject(CallSession::class.java)?.copy(id = doc.id)
                    }.getOrNull()
                }
                val incoming = if (pushCallAlertsEnabled) {
                    CallIncomingCoordinator.selectFreshIncomingCall(
                        sessions = sessions,
                        currentUserId = uid,
                        activeCallId = CallIncomingCoordinator.currentActiveCallRoomCode
                    )
                } else {
                    null
                }

                if (incoming != null) {
                    onIncomingCallDetected(incoming)
                } else {
                    silenceIncomingCall()
                }
            }
    }

    private fun onIncomingCallDetected(session: CallSession) {
        CallIncomingCoordinator.updateServiceIncomingCall(session)
        val roomCode = CallIncomingCoordinator.normalizeRoomCode(session.roomCode.ifBlank { session.id })
        if (roomCode.isBlank()) return

        if (lastClaimedRoomCode == roomCode && ringtoneController.isRinging) {
            return
        }

        if (CallIncomingCoordinator.tryClaimRinging(roomCode)) {
            lastClaimedRoomCode = roomCode
            acquireRingingWakeLock()
            notificationManager.showIncomingCallNotification(session)
            ringtoneController.startIncomingRingtone(roomCode)

            if (session.hostId.isNotBlank()) {
                serviceScope.launch {
                    val avatarBase64 = runCatching {
                        db.collection("creators").document(session.hostId).get().await()
                            .getString("avatarBase64")
                    }.getOrNull()
                    val bitmap = CallIncomingCoordinator.decodeAvatarBitmap(avatarBase64)
                    if (bitmap != null &&
                        lastClaimedRoomCode == roomCode &&
                        !CallIncomingCoordinator.isDismissed(roomCode) &&
                        ringtoneController.isRinging
                    ) {
                        notificationManager.showIncomingCallNotification(session, bitmap)
                    }
                }
            }
        }
    }

    private fun silenceIncomingCall() {
        CallIncomingCoordinator.updateServiceIncomingCall(null)
        lastClaimedRoomCode?.let { CallIncomingCoordinator.clearActiveRinging(it) }
        lastClaimedRoomCode = null
        releaseRingingWakeLock()
        if (ringtoneController.isRinging) {
            ringtoneController.stopIncomingRingtone()
            notificationManager.dismissIncomingCallNotification()
        }
    }

    private fun acquireRingingWakeLock() {
        runCatching {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            if (wakeLock == null) {
                wakeLock = pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "PulseCast:IncomingCallWakeLock"
                ).apply {
                    setReferenceCounted(false)
                }
            }
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(45_000L)
            }
        }
    }

    private fun releaseRingingWakeLock() {
        runCatching {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        }
    }

    private fun clearFirestoreListeners() {
        accountListener?.remove()
        accountListener = null
        callsListener?.remove()
        callsListener = null
    }

    private fun stopListeningAndShutdown() {
        authGraceJob?.cancel()
        authGraceJob = null
        clearFirestoreListeners()
        activeUid = null
        silenceIncomingCall()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        CallIncomingCoordinator.isBackgroundServiceRunning = false
        authGraceJob?.cancel()
        auth.removeAuthStateListener(authStateListener)
        clearFirestoreListeners()
        releaseRingingWakeLock()
        ringtoneController.release()
        notificationManager.dismissIncomingCallNotification()
        serviceScope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "IncomingCallSvc"
        private const val ACTION_STOP = "com.example.calls.ACTION_STOP_LISTENER"
        private const val REQUEST_RESTART = 4109

        fun start(context: Context): Boolean {
            val intent = Intent(context, IncomingCallListenerService::class.java)
            return runCatching {
                ContextCompat.startForegroundService(context, intent)
                true
            }.onFailure { err ->
                Log.w(TAG, "Deferred starting background call listener: ${err.message}")
            }.getOrDefault(false)
        }

        fun stop(context: Context) {
            CallIncomingCoordinator.setSessionPrefs(context, null, false)
            val intent = Intent(context, IncomingCallListenerService::class.java).apply {
                action = ACTION_STOP
            }
            runCatching {
                context.stopService(intent)
            }
        }
    }
}
