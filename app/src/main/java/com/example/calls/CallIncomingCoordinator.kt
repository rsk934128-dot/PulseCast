package com.example.calls

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import com.example.data.CALL_RING_WINDOW_MS
import com.example.data.CallSession
import com.example.data.isFreshRingingForUser
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs

/**
 * Coordinates incoming call ringing & notifications across [IncomingCallListenerService]
 * and [com.example.MainActivity] so calls ring reliably whether the app UI is open,
 * minimized, locked, or closed—without double-ringing or premature cancellation.
 */
object CallIncomingCoordinator {
    private const val PREFS_NAME = "pulsecast_call_listener_prefs"
    private const val KEY_SIGNED_IN_UID = "signed_in_uid"
    private const val KEY_ALERTS_ENABLED = "alerts_enabled"

    private val dismissedRoomCodes = ConcurrentHashMap.newKeySet<String>()
    private val firstObservedRingingClientMs = ConcurrentHashMap<String, Long>()

    @Volatile
    private var observedServerOffsetMs: Long = 0L

    @Volatile
    var isBackgroundServiceRunning: Boolean = false

    @Volatile
    var currentActiveCallRoomCode: String? = null

    @Volatile
    private var activeRingingRoomCode: String? = null

    private val _serviceIncomingCall = MutableStateFlow<CallSession?>(null)
    val serviceIncomingCall: StateFlow<CallSession?> = _serviceIncomingCall.asStateFlow()

    fun setSessionPrefs(context: Context, uid: String?, alertsEnabled: Boolean = true) {
        runCatching {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().apply {
                if (uid.isNullOrBlank()) {
                    remove(KEY_SIGNED_IN_UID)
                    putBoolean(KEY_ALERTS_ENABLED, false)
                } else {
                    putString(KEY_SIGNED_IN_UID, uid)
                    putBoolean(KEY_ALERTS_ENABLED, alertsEnabled)
                }
            }.apply()
        }
    }

    fun getPersistedSignedInUid(context: Context): String? = runCatching {
        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_SIGNED_IN_UID, null)
            ?.takeIf { it.isNotBlank() }
    }.getOrNull()

    fun isPersistedAlertsEnabled(context: Context): Boolean = runCatching {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        !prefs.getString(KEY_SIGNED_IN_UID, null).isNullOrBlank() &&
            prefs.getBoolean(KEY_ALERTS_ENABLED, true)
    }.getOrDefault(false)

    fun updateServerClockOffset(serverTimestampMs: Long?) {
        if (serverTimestampMs != null && serverTimestampMs > 0L) {
            observedServerOffsetMs = serverTimestampMs - System.currentTimeMillis()
        }
    }

    fun selectFreshIncomingCall(
        sessions: List<CallSession>,
        currentUserId: String,
        activeCallId: String? = currentActiveCallRoomCode,
        uiDismissedIds: Set<String> = emptySet(),
        nowMs: Long = System.currentTimeMillis()
    ): CallSession? {
        if (!activeCallId.isNullOrBlank() || currentUserId.isBlank()) return null
        val clientNowMs = nowMs
        val effectiveNowMs = clientNowMs + observedServerOffsetMs

        return sessions.firstOrNull { session ->
            val roomKey = normalizeRoomCode(session.roomCode.ifBlank { session.id })
            if (roomKey.isBlank()) return@firstOrNull false
            if (session.id in uiDismissedIds ||
                session.roomCode in uiDismissedIds ||
                roomKey in uiDismissedIds ||
                roomKey in dismissedRoomCodes
            ) {
                return@firstOrNull false
            }
            if (session.status != "ringing" ||
                session.hostId.isBlank() ||
                session.hostId == currentUserId ||
                currentUserId !in session.participantIds
            ) {
                return@firstOrNull false
            }

            val firstSeenMs = firstObservedRingingClientMs.getOrPut(roomKey) { clientNowMs }
            val isFreshLocally = (clientNowMs - firstSeenMs) <= CALL_RING_WINDOW_MS
            val sessionRefMs = (session.updatedAt ?: session.createdAt)?.toDate()?.time ?: clientNowMs

            session.isFreshRingingForUser(currentUserId, effectiveNowMs) ||
                (observedServerOffsetMs == 0L &&
                    isFreshLocally &&
                    abs(clientNowMs - sessionRefMs) <= 24 * 60 * 60 * 1000L)
        }
    }

    fun updateServiceIncomingCall(session: CallSession?) {
        _serviceIncomingCall.value = session
        if (session == null) {
            activeRingingRoomCode = null
        }
    }

    fun tryClaimRinging(roomCode: String): Boolean {
        val key = normalizeRoomCode(roomCode)
        if (key.isBlank() || key in dismissedRoomCodes) return false
        synchronized(this) {
            if (activeRingingRoomCode == key) return false
            activeRingingRoomCode = key
            return true
        }
    }

    fun clearActiveRinging(roomCode: String? = null) {
        synchronized(this) {
            if (roomCode == null) {
                activeRingingRoomCode = null
            } else {
                val key = normalizeRoomCode(roomCode)
                if (activeRingingRoomCode == key) {
                    activeRingingRoomCode = null
                }
            }
        }
    }

    fun dismissCall(roomCode: String) {
        val key = normalizeRoomCode(roomCode)
        if (key.isNotBlank()) {
            dismissedRoomCodes.add(key)
        }
        clearActiveRinging(roomCode)
        val current = _serviceIncomingCall.value
        if (current != null && normalizeRoomCode(current.roomCode.ifBlank { current.id }) == key) {
            _serviceIncomingCall.value = null
        }
    }

    fun isDismissed(roomCode: String): Boolean {
        val key = normalizeRoomCode(roomCode)
        return key.isNotBlank() && key in dismissedRoomCodes
    }

    fun clearDismissed() {
        dismissedRoomCodes.clear()
        firstObservedRingingClientMs.clear()
    }

    fun normalizeRoomCode(raw: String): String =
        raw.trim().uppercase().replace(Regex("[^A-Z0-9\\-]"), "")

    fun decodeAvatarBitmap(avatarBase64: String?): Bitmap? {
        val raw = avatarBase64?.trim().orEmpty()
        if (raw.isEmpty()) return null
        val payload = raw.substringAfter("base64,", raw)
        return runCatching {
            val bytes = Base64.decode(payload, Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }.getOrNull()
    }
}
