package com.example.calls

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.example.R
import com.example.data.CallSession
import com.example.security.configureAppCheck
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

sealed interface CallNotificationAction {
    val roomCode: String

    data class Answer(override val roomCode: String) : CallNotificationAction
    data class Decline(override val roomCode: String) : CallNotificationAction
    data class Hangup(override val roomCode: String) : CallNotificationAction
}

object CallActionBus {
    private val _pendingAction = MutableStateFlow<CallNotificationAction?>(null)
    val pendingAction: StateFlow<CallNotificationAction?> = _pendingAction.asStateFlow()

    private val _pendingIncomingPreview = MutableStateFlow<CallSession?>(null)
    val pendingIncomingPreview: StateFlow<CallSession?> = _pendingIncomingPreview.asStateFlow()

    private val _pendingOpenChatId = MutableStateFlow<String?>(null)
    val pendingOpenChatId: StateFlow<String?> = _pendingOpenChatId.asStateFlow()

    fun emit(action: CallNotificationAction) {
        _pendingAction.value = action
    }

    fun clear(action: CallNotificationAction) {
        if (_pendingAction.value == action) {
            _pendingAction.value = null
        }
    }

    fun setIncomingPreview(session: CallSession?) {
        _pendingIncomingPreview.value = session
    }

    fun emitOpenChat(chatId: String) {
        val clean = chatId.trim()
        if (clean.isNotEmpty()) {
            _pendingOpenChatId.value = clean
        }
    }

    fun clearOpenChat(chatId: String) {
        if (_pendingOpenChatId.value == chatId) {
            _pendingOpenChatId.value = null
        }
    }
}

class CallActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val roomCode = intent.getStringExtra(EXTRA_ROOM_CODE).orEmpty().trim()
        when (intent.action) {
            ACTION_DECLINE_CALL -> {
                CallRingtoneController.stopAllGlobal(context)
                CallNotificationManager(context).dismissIncomingCallNotification()
                CallActionBus.setIncomingPreview(null)
                if (roomCode.isNotEmpty()) {
                    CallIncomingCoordinator.dismissCall(roomCode)
                    CallActionBus.emit(CallNotificationAction.Decline(roomCode))
                    val pendingResult = goAsync()
                    CoroutineScope(Dispatchers.IO).launch {
                        try {
                            configureAppCheck(context, intent)
                            val currentUser = FirebaseAuth.getInstance().currentUser
                            if (currentUser != null) {
                                val dbId = context.getString(R.string.firestore_database_id)
                                val db = FirebaseFirestore.getInstance(dbId)
                                db.collection("call_sessions")
                                    .document(roomCode)
                                    .update(
                                        mapOf(
                                            "status" to "ended",
                                            "durationSec" to 0L,
                                            "updatedAt" to FieldValue.serverTimestamp()
                                        )
                                    )
                                    .await()
                            }
                        } catch (_: Exception) {
                        } finally {
                            pendingResult.finish()
                        }
                    }
                }
            }

            ACTION_HANGUP_CALL -> {
                CallRingtoneController.stopAllGlobal(context)
                CallNotificationManager(context).dismissOngoingCallNotification()
                CallNotificationManager(context).dismissIncomingCallNotification()
                CallActionBus.setIncomingPreview(null)
                ScreenShareService.stop(context)
                if (roomCode.isNotEmpty()) {
                    CallIncomingCoordinator.dismissCall(roomCode)
                    CallActionBus.emit(CallNotificationAction.Hangup(roomCode))
                    val pendingResult = goAsync()
                    CoroutineScope(Dispatchers.IO).launch {
                        try {
                            configureAppCheck(context, intent)
                            val currentUser = FirebaseAuth.getInstance().currentUser
                            if (currentUser != null) {
                                val dbId = context.getString(R.string.firestore_database_id)
                                val db = FirebaseFirestore.getInstance(dbId)
                                val docRef = db.collection("call_sessions").document(roomCode)
                                docRef.update(
                                    mapOf(
                                        "status" to "ended",
                                        "updatedAt" to FieldValue.serverTimestamp()
                                    )
                                ).await()
                            }
                        } catch (_: Exception) {
                        } finally {
                            pendingResult.finish()
                        }
                    }
                }
            }
        }
    }

    companion object {
        const val ACTION_SHOW_INCOMING_CALL = "com.example.calls.ACTION_SHOW_INCOMING_CALL"
        const val ACTION_ANSWER_CALL = "com.example.calls.ACTION_ANSWER_CALL"
        const val ACTION_DECLINE_CALL = "com.example.calls.ACTION_DECLINE_CALL"
        const val ACTION_HANGUP_CALL = "com.example.calls.ACTION_HANGUP_CALL"
        const val ACTION_OPEN_CHAT = "com.example.calls.ACTION_OPEN_CHAT"
        const val EXTRA_ROOM_CODE = "extra_room_code"
        const val EXTRA_CHAT_ID = "extra_chat_id"
        const val EXTRA_CALL_ACTION = "extra_call_action"
        const val EXTRA_CALLER_NAME = "extra_caller_name"
        const val EXTRA_CALL_TYPE = "extra_call_type"
        const val EXTRA_HOST_ID = "extra_host_id"
    }
}
