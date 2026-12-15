package com.example.data

import androidx.annotation.Keep
import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.IgnoreExtraProperties
import com.google.firebase.firestore.PropertyName
import com.google.firebase.firestore.ServerTimestamp

const val ONLINE_ACTIVITY_WINDOW_MS: Long = 5 * 60 * 1000L

fun resolveIsUserOnline(
    isOnlineFlag: Boolean,
    lastActiveAt: Timestamp?,
    updatedAt: Timestamp? = null,
    nowMillis: Long = System.currentTimeMillis(),
    windowMs: Long = ONLINE_ACTIVITY_WINDOW_MS
): Boolean {
    if (!isOnlineFlag) return false
    val referenceTimestamp = lastActiveAt ?: updatedAt ?: return true
    val ageMs = nowMillis - referenceTimestamp.toDate().time
    return ageMs <= windowMs
}

@Keep
@IgnoreExtraProperties
data class UserAccount(
    @DocumentId val id: String = "",
    val userId: String = "",
    val email: String = "",
    val displayName: String = "",
    val pushCallAlerts: Boolean = true,
    val pushMessageAlerts: Boolean = true,
    val hdVideoDefault: Boolean = true,
    @get:PropertyName("isOnline")
    @PropertyName("isOnline")
    val isOnline: Boolean = false,
    val lastActiveAt: Timestamp? = null,
    val photoUrl: String? = null,
    val avatarBase64: String? = null,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

fun UserAccount.isRecentlyOnline(nowMillis: Long = System.currentTimeMillis()): Boolean =
    resolveIsUserOnline(
        isOnlineFlag = isOnline,
        lastActiveAt = lastActiveAt,
        updatedAt = updatedAt,
        nowMillis = nowMillis
    )

@Keep
@IgnoreExtraProperties
data class CreatorProfile(
    @DocumentId val id: String = "",
    val userId: String = "",
    val displayName: String = "",
    val handle: String = "",
    val bio: String? = null,
    val status: String? = "online",
    @get:PropertyName("isDiscoverable")
    @PropertyName("isDiscoverable")
    val isDiscoverable: Boolean = true,
    @get:PropertyName("isOnline")
    @PropertyName("isOnline")
    val isOnline: Boolean = false,
    val lastActiveAt: Timestamp? = null,
    val photoUrl: String? = null,
    val avatarBase64: String? = null,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

fun CreatorProfile.isRecentlyOnline(nowMillis: Long = System.currentTimeMillis()): Boolean =
    resolveIsUserOnline(
        isOnlineFlag = isOnline,
        lastActiveAt = lastActiveAt,
        updatedAt = updatedAt,
        nowMillis = nowMillis
    )

@IgnoreExtraProperties
data class PublishedVideo(
    @DocumentId val id: String = "",
    val authorId: String = "",
    val authorName: String = "",
    val title: String = "",
    val description: String? = null,
    val category: String = "Tech",
    val videoUri: String? = null,
    val coverKey: String? = null,
    val thumbnailBase64: String? = null,
    val visibility: String = "public",
    val likesCount: Long = 0L,
    val commentsCount: Long = 0L,
    val durationSec: Long = 0L,
    val backgroundTrackId: String? = null,
    val backgroundTrackVolume: Int? = null,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

const val PULSECAST_SHARE_BASE_URL: String =
    "https://ais-pre-dofgxbkngvc4krc7wuq3gc-203938555597.asia-southeast1.run.app"

fun resolveVideoShareUrl(
    video: PublishedVideo,
    fallbackBaseUrl: String = PULSECAST_SHARE_BASE_URL
): String {
    val directUri = video.videoUri?.trim().orEmpty()
    if (directUri.startsWith("https://", ignoreCase = true) ||
        directUri.startsWith("http://", ignoreCase = true)
    ) {
        return directUri
    }
    val cleanBase = fallbackBaseUrl.trimEnd('/')
    val cleanId = video.id.trim()
    if (cleanId.isBlank()) return cleanBase
    val encodedId = java.net.URLEncoder.encode(cleanId, Charsets.UTF_8.name())
    return "$cleanBase/?videoId=$encodedId"
}

@IgnoreExtraProperties
data class VideoComment(
    @DocumentId val id: String = "",
    val videoId: String = "",
    val authorId: String = "",
    val authorName: String = "",
    val text: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null
)

@IgnoreExtraProperties
data class ChatThread(
    @DocumentId val id: String = "",
    val title: String = "",
    val isGroup: Boolean = false,
    val participantIds: List<String> = emptyList(),
    val participantNames: List<String>? = null,
    val createdBy: String = "",
    val lastMessageText: String = "",
    val lastMessageSenderId: String = "",
    @ServerTimestamp val lastMessageAt: Timestamp? = null,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

val CHAT_REACTION_EMOJIS: List<String> = listOf(
    "👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "👏"
)

data class MessageReactionSummary(
    val emoji: String,
    val count: Int,
    val reactedByMe: Boolean,
    val userIds: List<String>
)

fun normalizeRawReactionsMap(raw: Map<*, *>?): Map<String, List<String>> {
    if (raw == null) return emptyMap()
    val result = linkedMapOf<String, List<String>>()
    CHAT_REACTION_EMOJIS.forEach { emoji ->
        val entry = raw[emoji] as? List<*> ?: return@forEach
        val cleanUids = entry.mapNotNull { (it as? String)?.trim()?.takeIf(String::isNotBlank) }
            .distinct()
            .take(20)
        if (cleanUids.isNotEmpty()) {
            result[emoji] = cleanUids
        }
    }
    return result
}

fun toggleReactionInMap(
    current: Map<String, List<String>>?,
    emoji: String,
    uid: String
): Map<String, List<String>> {
    val cleanUid = uid.trim()
    if (cleanUid.isBlank() || emoji !in CHAT_REACTION_EMOJIS) {
        return current?.let(::normalizeRawReactionsMap) ?: emptyMap()
    }
    val updated = linkedMapOf<String, List<String>>()
    current?.forEach { (key, list) ->
        if (key in CHAT_REACTION_EMOJIS) {
            val cleanList = list.mapNotNull { it.trim().takeIf(String::isNotBlank) }.distinct().take(20)
            if (cleanList.isNotEmpty()) {
                updated[key] = cleanList
            }
        }
    }
    val existingUids = updated[emoji].orEmpty()
    val nextUids = if (cleanUid in existingUids) {
        existingUids.filter { it != cleanUid }
    } else {
        (existingUids + cleanUid).distinct().take(20)
    }
    if (nextUids.isEmpty()) {
        updated.remove(emoji)
    } else {
        updated[emoji] = nextUids
    }
    return updated
}

fun summarizeMessageReactions(
    reactions: Map<String, List<String>>?,
    currentUserId: String
): List<MessageReactionSummary> {
    if (reactions.isNullOrEmpty()) return emptyList()
    return CHAT_REACTION_EMOJIS.mapNotNull { emoji ->
        val uids = reactions[emoji]
            ?.mapNotNull { it.trim().takeIf(String::isNotBlank) }
            ?.distinct()
            .orEmpty()
        if (uids.isEmpty()) null
        else MessageReactionSummary(
            emoji = emoji,
            count = uids.size,
            reactedByMe = currentUserId in uids,
            userIds = uids
        )
    }
}

@Keep
@IgnoreExtraProperties
data class ChatMessage(
    @DocumentId val id: String = "",
    val chatId: String = "",
    val senderId: String = "",
    val senderName: String = "",
    val messageType: String = "text",
    val text: String = "",
    val imageBase64: String? = null,
    val voiceDurationSec: Long? = null,
    val reactions: Map<String, List<String>>? = null,
    val participantIds: List<String> = emptyList(),
    val isRead: Boolean = false,
    @ServerTimestamp val createdAt: Timestamp? = null
)

const val CALL_RING_WINDOW_MS: Long = 3 * 60 * 1000L

@Keep
@IgnoreExtraProperties
data class CallSession(
    @DocumentId val id: String = "",
    val hostId: String = "",
    val hostName: String = "",
    val roomCode: String = "",
    val callType: String = "video",
    val status: String = "ringing",
    val participantIds: List<String> = emptyList(),
    val participantNames: List<String>? = null,
    val durationSec: Long = 0L,
    val backgroundTrackId: String? = null,
    val backgroundTrackVolume: Int? = null,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

fun CallSession.isFreshRingingForUser(
    currentUserId: String,
    nowMillis: Long = System.currentTimeMillis()
): Boolean {
    if (status != "ringing") return false
    if (hostId.isBlank() || hostId == currentUserId) return false
    if (currentUserId !in participantIds) return false
    val refTimestamp = updatedAt ?: createdAt ?: return true
    return (nowMillis - refTimestamp.toDate().time) <= CALL_RING_WINDOW_MS
}

@Keep
@IgnoreExtraProperties
data class CallSignal(
    @DocumentId val id: String = "",
    val callId: String = "",
    val senderId: String = "",
    val recipientId: String = "",
    val type: String = "",
    val sdp: String? = null,
    val sdpMid: String? = null,
    val sdpMLineIndex: Int? = null,
    val candidate: String? = null,
    @ServerTimestamp val createdAt: Timestamp? = null
)

@IgnoreExtraProperties
data class AdminRecord(
    @DocumentId val id: String = "",
    val userId: String = "",
    val displayName: String = "",
    val email: String = "",
    val role: String = "moderator",
    val grantedBy: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

const val DEVICE_ONLINE_WINDOW_MS: Long = 3 * 60 * 1000L

@Keep
@IgnoreExtraProperties
data class RegisteredDevice(
    @DocumentId val id: String = "",
    val deviceId: String = "",
    val userId: String = "",
    val ownerName: String = "",
    val ownerEmail: String = "",
    val deviceName: String = "",
    val platform: String = "android",
    @get:PropertyName("isOnline")
    @PropertyName("isOnline")
    val isOnline: Boolean = false,
    val remoteStudioReady: Boolean = true,
    val lastSeenAt: Timestamp? = null,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

fun RegisteredDevice.isRecentlyOnline(nowMillis: Long = System.currentTimeMillis()): Boolean =
    resolveIsUserOnline(
        isOnlineFlag = isOnline,
        lastActiveAt = lastSeenAt,
        updatedAt = updatedAt,
        nowMillis = nowMillis,
        windowMs = DEVICE_ONLINE_WINDOW_MS
    )

@Keep
@IgnoreExtraProperties
data class RemoteDeviceSession(
    @DocumentId val id: String = "",
    val sessionId: String = "",
    val adminId: String = "",
    val adminName: String = "",
    val targetUserId: String = "",
    val targetDeviceId: String = "",
    val targetDeviceName: String = "",
    val status: String = "pending_approval",
    val consentGranted: Boolean = false,
    val cameraEnabled: Boolean = true,
    val micEnabled: Boolean = true,
    val cameraFacing: String = "front",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class RemoteDeviceSignal(
    @DocumentId val id: String = "",
    val sessionId: String = "",
    val senderId: String = "",
    val senderRole: String = "",
    val recipientRole: String = "",
    val type: String = "",
    val sdp: String? = null,
    val sdpMid: String? = null,
    val sdpMLineIndex: Int? = null,
    val candidate: String? = null,
    @ServerTimestamp val createdAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class PublicAppConfig(
    @DocumentId val id: String = "",
    val webBaseUrl: String = "https://callsync-ten.vercel.app",
    val turnUrls: List<String> = emptyList(),
    val turnUsername: String? = null,
    val turnCredential: String? = null,
    val updatedBy: String = "",
    @ServerTimestamp val updatedAt: Timestamp? = null
) {
    fun toTurnRelayConfig(): com.example.calls.TurnRelayConfig =
        com.example.calls.TurnRelayConfig(
            urls = turnUrls,
            username = turnUsername.orEmpty(),
            credential = turnCredential.orEmpty()
        )
}

