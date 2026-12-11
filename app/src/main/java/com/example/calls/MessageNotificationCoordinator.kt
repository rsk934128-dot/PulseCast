package com.example.calls

import com.example.data.ChatThread
import java.util.concurrent.ConcurrentHashMap

/**
 * Coordinates real-time incoming chat message alerts across [IncomingCallListenerService]
 * and [com.example.MainActivity] so new messages trigger notifications & sound exactly once,
 * skip historical threads on initial sync, and stay quiet for the chat currently open on screen.
 */
object MessageNotificationCoordinator {

    private val baselineSeededUsers = ConcurrentHashMap.newKeySet<String>()
    private val knownThreadSignatures = ConcurrentHashMap<String, String>()
    private val claimedEventKeys = ConcurrentHashMap.newKeySet<String>()

    @Volatile
    var isAppForeground: Boolean = false

    @Volatile
    var isViewingChatsTab: Boolean = false

    @Volatile
    var activeOpenChatId: String? = null

    fun isActivelyViewingChat(chatId: String): Boolean {
        if (chatId.isBlank()) return false
        return isAppForeground && isViewingChatsTab && activeOpenChatId == chatId
    }

    fun collectNewIncomingThreads(
        chats: List<ChatThread>,
        currentUserId: String,
        alertsEnabled: Boolean
    ): List<ChatThread> {
        if (currentUserId.isBlank()) return emptyList()

        val firstBaselineSync = baselineSeededUsers.add(currentUserId)
        if (firstBaselineSync) {
            for (chat in chats) {
                if (chat.id.isBlank()) continue
                val sig = signatureFor(chat)
                knownThreadSignatures["$currentUserId|${chat.id}"] = sig
            }
            return emptyList()
        }

        val triggered = mutableListOf<ChatThread>()
        for (chat in chats) {
            if (chat.id.isBlank()) continue
            val mapKey = "$currentUserId|${chat.id}"
            val sig = signatureFor(chat)
            val prevSig = knownThreadSignatures.put(mapKey, sig)
            if (prevSig == sig) continue

            if (!alertsEnabled) continue
            val senderId = chat.lastMessageSenderId.trim()
            if (senderId.isBlank() || senderId == currentUserId) continue
            val preview = chat.lastMessageText.trim()
            if (preview.isBlank() || preview == "Thread started") continue

            if (claimedEventKeys.add("$currentUserId|$sig")) {
                if (claimedEventKeys.size > 500) {
                    // Prevent unbounded growth across long sessions while preserving current state
                    claimedEventKeys.clear()
                    claimedEventKeys.add("$currentUserId|$sig")
                }
                triggered.add(chat)
            }
        }
        return triggered
    }

    fun resolveSenderName(chat: ChatThread): String {
        if (!chat.isGroup && chat.title.isNotBlank()) {
            return chat.title.trim()
        }
        val names = chat.participantNames.orEmpty()
            .map { it.trim() }
            .filter { it.isNotBlank() }
        return when {
            names.size > 1 -> names.last()
            chat.title.isNotBlank() -> chat.title.trim()
            else -> "PulseCast"
        }
    }

    fun signatureFor(chat: ChatThread): String {
        val ts = chat.lastMessageAt ?: chat.updatedAt ?: chat.createdAt
        val ms = ts?.toDate()?.time ?: 0L
        return "${chat.id}|${chat.lastMessageSenderId}|$ms|${chat.lastMessageText}"
    }

    fun reset() {
        baselineSeededUsers.clear()
        knownThreadSignatures.clear()
        claimedEventKeys.clear()
        activeOpenChatId = null
    }
}
