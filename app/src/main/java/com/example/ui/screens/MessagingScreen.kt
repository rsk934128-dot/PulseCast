package com.example.ui.screens

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AddReaction
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VideoCall
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.R
import com.example.data.CHAT_REACTION_EMOJIS
import com.example.data.ChatMessage
import com.example.data.ChatThread
import com.example.data.CreatorProfile
import com.example.data.MessageReactionSummary
import com.example.data.UserAccount
import com.example.data.isRecentlyOnline
import com.example.data.summarizeMessageReactions
import com.example.media.VoiceNoteRecorder
import com.example.media.decodeBase64ToBitmap
import com.example.media.encodeUriImageToBase64
import com.example.media.formatDuration
import com.example.permissions.openPulseCastAppSettings
import com.example.ui.PulseCastViewModel
import com.example.ui.UiState
import com.example.ui.components.UserAvatarWithStatus
import com.google.accompanist.permissions.ExperimentalPermissionsApi
import com.google.accompanist.permissions.isGranted
import com.google.accompanist.permissions.rememberPermissionState
import com.google.accompanist.permissions.shouldShowRationale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun MessagingScreen(
    viewModel: PulseCastViewModel,
    onNavigateToCall: () -> Unit,
    modifier: Modifier = Modifier
) {
    val chatsState by viewModel.chatsState.collectAsStateWithLifecycle()
    val creatorsState by viewModel.creatorsState.collectAsStateWithLifecycle()
    val selectedChatId by viewModel.selectedChatId.collectAsStateWithLifecycle()
    val messages by viewModel.selectedChatMessages.collectAsStateWithLifecycle()
    val selectedParticipants by viewModel.selectedChatParticipants.collectAsStateWithLifecycle()
    val currentUserAccount by viewModel.userAccountState.collectAsStateWithLifecycle()

    var nowMillis by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000L)
            nowMillis = System.currentTimeMillis()
        }
    }

    val participantProfiles = remember(creatorsState, selectedParticipants) {
        buildMap {
            (creatorsState as? UiState.Success)?.data?.forEach { profile ->
                if (profile.userId.isNotBlank()) put(profile.userId, profile)
            }
            putAll(selectedParticipants)
        }
    }

    var showNewChatDialog by remember { mutableStateOf(false) }

    val selectedChat = remember(chatsState, selectedChatId) {
        (chatsState as? UiState.Success)?.data?.firstOrNull { it.id == selectedChatId }
    }

    if (selectedChat != null) {
        ChatConversationScreen(
            chat = selectedChat,
            currentUserId = viewModel.currentUserId,
            messages = messages,
            participantProfiles = participantProfiles,
            currentUserAccount = currentUserAccount,
            nowMillis = nowMillis,
            onBack = { viewModel.selectChat(null) },
            onMessagesSeen = { msgs -> viewModel.markMessagesRead(selectedChat.id, msgs) },
            onSendText = { text -> viewModel.sendMessage(selectedChat, "text", text) },
            onSendImage = { base64, caption ->
                viewModel.sendMessage(selectedChat, "image", caption, imageBase64 = base64)
            },
            onSendVoice = { durationSec ->
                viewModel.sendMessage(selectedChat, "voice", "Voice note", voiceDurationSec = durationSec)
            },
            onToggleReaction = { msg, emoji ->
                viewModel.toggleMessageReaction(selectedChat.id, msg.id, emoji)
            },
            onStartCall = { callType ->
                viewModel.startCall(callType, linkedChat = selectedChat)
                onNavigateToCall()
            },
            onViewCreatorProfile = { uid, name -> viewModel.openCreatorProfile(uid, name) },
            onShowNotice = { msg -> viewModel.showSnackbar(msg) },
            modifier = modifier
        )
    } else {
        ChatListScreen(
            viewModel = viewModel,
            onSelectChat = { thread -> viewModel.selectChat(thread.id) },
            onNewChatClick = { showNewChatDialog = true },
            onStartDirectChat = { creator -> viewModel.startOrOpenDirectChat(creator) },
            onCallCreator = { creator, callType ->
                viewModel.startCall(callType, targetCreator = creator)
                onNavigateToCall()
            },
            onViewProfile = { creator -> viewModel.openCreatorProfile(creator) },
            modifier = modifier
        )
    }

    if (showNewChatDialog) {
        val creators = (creatorsState as? UiState.Success)?.data
            ?.filter { it.userId != viewModel.currentUserId }
            ?: emptyList()
        NewChatDialog(
            creators = creators,
            nowMillis = nowMillis,
            onDismiss = { showNewChatDialog = false },
            onCreate = { title, selectedCreators ->
                val isGroup = selectedCreators.size > 1 || title.isNotBlank()
                val finalTitle = title.ifBlank {
                    selectedCreators.firstOrNull()?.displayName ?: "Studio Notes"
                }
                viewModel.createChatThread(
                    title = finalTitle,
                    isGroup = isGroup,
                    participantIds = selectedCreators.map { it.userId },
                    participantNames = selectedCreators.map { it.displayName }
                )
                showNewChatDialog = false
            }
        )
    }
}

@OptIn(ExperimentalPermissionsApi::class)
@Composable
private fun ChatConversationScreen(
    chat: ChatThread,
    currentUserId: String,
    messages: List<ChatMessage>,
    participantProfiles: Map<String, CreatorProfile>,
    currentUserAccount: UserAccount?,
    nowMillis: Long,
    onBack: () -> Unit,
    onMessagesSeen: (List<ChatMessage>) -> Unit,
    onSendText: (String) -> Unit,
    onSendImage: (String, String) -> Unit,
    onSendVoice: (Long) -> Unit,
    onToggleReaction: (ChatMessage, String) -> Unit,
    onStartCall: (String) -> Unit,
    onViewCreatorProfile: ((String, String?) -> Unit)? = null,
    onShowNotice: (String) -> Unit = {},
    modifier: Modifier = Modifier
) {
    BackHandler(onBack = onBack)
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var isRecordingVoice by remember { mutableStateOf(false) }
    val voiceRecorder = remember(context) { VoiceNoteRecorder(context) }

    DisposableEffect(Unit) {
        onDispose { voiceRecorder.release() }
    }

    LaunchedEffect(messages) {
        onMessagesSeen(messages)
    }

    val imagePicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        if (uri != null) {
            scope.launch {
                val base64 = encodeUriImageToBase64(context, uri)
                if (base64 != null) {
                    onSendImage(base64, "Shared photo")
                } else {
                    onShowNotice(context.getString(R.string.chat_photo_encode_error))
                }
            }
        }
    }

    var requestedVoicePermission by remember { mutableStateOf(false) }
    val micPermissionState = rememberPermissionState(
        permission = Manifest.permission.RECORD_AUDIO
    ) { granted ->
        requestedVoicePermission = true
        if (granted) {
            isRecordingVoice = voiceRecorder.startRecording()
        }
    }

    ChatConversationContent(
        chat = chat,
        currentUserId = currentUserId,
        messages = messages,
        participantProfiles = participantProfiles,
        currentUserAccount = currentUserAccount,
        nowMillis = nowMillis,
        isRecordingVoice = isRecordingVoice,
        onBack = onBack,
        onSendText = onSendText,
        onPickImage = {
            imagePicker.launch(
                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
            )
        },
        onToggleVoiceRecord = {
            if (isRecordingVoice) {
                val sec = voiceRecorder.stopRecording()
                isRecordingVoice = false
                onSendVoice(sec)
            } else if (micPermissionState.status.isGranted) {
                isRecordingVoice = voiceRecorder.startRecording()
            } else if (requestedVoicePermission && !micPermissionState.status.shouldShowRationale) {
                openPulseCastAppSettings(context)
            } else {
                micPermissionState.launchPermissionRequest()
            }
        },
        onPlayVoice = { voiceRecorder.playLastOrStop {} },
        onToggleReaction = onToggleReaction,
        onStartCall = onStartCall,
        onViewCreatorProfile = onViewCreatorProfile,
        onShowNotice = onShowNotice,
        modifier = modifier
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatConversationContent(
    chat: ChatThread,
    currentUserId: String,
    messages: List<ChatMessage>,
    participantProfiles: Map<String, CreatorProfile>,
    currentUserAccount: UserAccount? = null,
    nowMillis: Long = System.currentTimeMillis(),
    isRecordingVoice: Boolean = false,
    onBack: () -> Unit,
    onSendText: (String) -> Unit,
    onPickImage: () -> Unit,
    onToggleVoiceRecord: () -> Unit,
    onPlayVoice: () -> Unit,
    onStartCall: (String) -> Unit,
    modifier: Modifier = Modifier,
    onViewCreatorProfile: ((String, String?) -> Unit)? = null,
    onCopyMessage: ((String) -> Unit)? = null,
    onToggleReaction: (ChatMessage, String) -> Unit = { _, _ -> },
    onShowNotice: (String) -> Unit = {}
) {
    val context = LocalContext.current
    var messageDraft by remember { mutableStateOf("") }
    var fullScreenPhotoBitmap by remember { mutableStateOf<Bitmap?>(null) }
    var copiedMessageId by remember { mutableStateOf<String?>(null) }
    var activeReactionPickerMessageId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(copiedMessageId) {
        if (copiedMessageId != null) {
            delay(2000L)
            copiedMessageId = null
        }
    }
    val handleCopyText: (String, String) -> Unit = { messageId, textToCopy ->
        if (textToCopy.isNotBlank()) {
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            clipboard?.setPrimaryClip(ClipData.newPlainText("PulseCast Message", textToCopy))
            copiedMessageId = messageId
            onCopyMessage?.invoke(textToCopy)
            onShowNotice(context.getString(R.string.chat_message_copied))
        }
    }
    val peerIds = remember(chat.participantIds, currentUserId) {
        chat.participantIds.filter { it != currentUserId }
    }
    val selfIsOnline = remember(currentUserAccount, participantProfiles, currentUserId, nowMillis) {
        (currentUserAccount?.isRecentlyOnline(nowMillis) == true) ||
            (participantProfiles[currentUserId]?.isRecentlyOnline(nowMillis) == true)
    }
    val onlinePeerCount = remember(peerIds, participantProfiles, nowMillis) {
        peerIds.count { uid -> participantProfiles[uid]?.isRecentlyOnline(nowMillis) == true }
    }
    val headerIsOnline = if (peerIds.isNotEmpty()) onlinePeerCount > 0 else selfIsOnline
    val headerSubtitle = remember(chat.isGroup, peerIds, onlinePeerCount, headerIsOnline, chat.participantIds.size) {
        when {
            !chat.isGroup && peerIds.isNotEmpty() ->
                if (headerIsOnline) "Online · Encrypted sync" else "Offline · Encrypted sync"
            chat.isGroup ->
                "$onlinePeerCount online · ${chat.participantIds.size} participant(s)"
            else ->
                if (headerIsOnline) "Online · Studio notes" else "Offline · Studio notes"
        }
    }

    val headerPeerProfile = remember(chat.isGroup, peerIds, participantProfiles) {
        if (chat.isGroup) null else peerIds.firstOrNull()?.let { participantProfiles[it] }
    }

    Scaffold(
        modifier = modifier.fillMaxSize(),
        topBar = {
            TopAppBar(
                title = {
                    val headerTargetId = if (!chat.isGroup) peerIds.firstOrNull() else null
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = if (headerTargetId != null && onViewCreatorProfile != null) {
                            Modifier
                                .clip(RoundedCornerShape(10.dp))
                                .clickable { onViewCreatorProfile(headerTargetId, chat.title) }
                                .padding(vertical = 2.dp, horizontal = 2.dp)
                                .testTag("chat_header_profile_button")
                        } else {
                            Modifier
                        }
                    ) {
                        UserAvatarWithStatus(
                            displayName = chat.title,
                            isOnline = headerIsOnline,
                            avatarSize = 38.dp,
                            isGroup = chat.isGroup,
                            photoUrl = headerPeerProfile?.photoUrl,
                            avatarBase64 = headerPeerProfile?.avatarBase64,
                            indicatorTestTag = "chat_header_online_indicator"
                        )
                        Column {
                            Text(chat.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                text = headerSubtitle,
                                style = MaterialTheme.typography.bodySmall,
                                color = if (headerIsOnline) {
                                    MaterialTheme.colorScheme.primary
                                } else {
                                    MaterialTheme.colorScheme.onSurfaceVariant
                                }
                            )
                        }
                    }
                },
                navigationIcon = {
                    IconButton(onClick = onBack, modifier = Modifier.testTag("chat_back_button")) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back to chats")
                    }
                },
                actions = {
                    IconButton(
                        onClick = { onStartCall("audio") },
                        modifier = Modifier.testTag("chat_audio_call_button")
                    ) {
                        Icon(Icons.Filled.Call, contentDescription = "Start audio call", tint = MaterialTheme.colorScheme.primary)
                    }
                    IconButton(
                        onClick = { onStartCall("video") },
                        modifier = Modifier.testTag("chat_video_call_button")
                    ) {
                        Icon(Icons.Filled.VideoCall, contentDescription = "Start video call", tint = MaterialTheme.colorScheme.primary)
                    }
                }
            )
        }
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            LazyColumn(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                items(messages, key = { it.id }) { msg ->
                    val senderProfile = participantProfiles[msg.senderId]
                    val senderIsOnline = if (msg.senderId == currentUserId) {
                        selfIsOnline
                    } else {
                        senderProfile?.isRecentlyOnline(nowMillis) == true
                    }
                    MessageBubble(
                        message = msg,
                        currentUserId = currentUserId,
                        isMine = msg.senderId == currentUserId,
                        isCopied = copiedMessageId == msg.id,
                        showReactionPicker = activeReactionPickerMessageId == msg.id,
                        senderIsOnline = senderIsOnline,
                        senderPhotoUrl = senderProfile?.photoUrl,
                        senderAvatarBase64 = senderProfile?.avatarBase64,
                        onAvatarClick = if (msg.senderId != currentUserId && onViewCreatorProfile != null) {
                            { onViewCreatorProfile(msg.senderId, msg.senderName) }
                        } else {
                            null
                        },
                        onCopyText = { text -> handleCopyText(msg.id, text) },
                        onToggleReactionPicker = {
                            activeReactionPickerMessageId =
                                if (activeReactionPickerMessageId == msg.id) null else msg.id
                        },
                        onSelectReaction = { emoji ->
                            activeReactionPickerMessageId = null
                            onToggleReaction(msg, emoji)
                        },
                        onImageClick = { bmp -> fullScreenPhotoBitmap = bmp },
                        onPlayVoice = onPlayVoice
                    )
                }
            }

            Surface(
                color = MaterialTheme.colorScheme.surface,
                tonalElevation = 4.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    IconButton(
                        onClick = onPickImage,
                        modifier = Modifier.testTag("chat_pick_image_button")
                    ) {
                        Icon(Icons.Filled.Image, contentDescription = "Send photo")
                    }

                    IconButton(
                        onClick = onToggleVoiceRecord,
                        modifier = Modifier.testTag("chat_voice_button")
                    ) {
                        Icon(
                            imageVector = if (isRecordingVoice) Icons.Filled.Stop else Icons.Filled.Mic,
                            contentDescription = if (isRecordingVoice) "Stop voice note" else "Record voice note",
                            tint = if (isRecordingVoice) MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.onSurface
                        )
                    }

                    OutlinedTextField(
                        value = messageDraft,
                        onValueChange = { messageDraft = it },
                        placeholder = {
                            Text(if (isRecordingVoice) "Recording voice note..." else "Message...")
                        },
                        singleLine = true,
                        modifier = Modifier
                            .weight(1f)
                            .testTag("message_input")
                    )

                    IconButton(
                        onClick = {
                            if (messageDraft.isNotBlank()) {
                                onSendText(messageDraft)
                                messageDraft = ""
                            }
                        },
                        modifier = Modifier.testTag("send_message_button")
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.Send,
                            contentDescription = "Send message",
                            tint = MaterialTheme.colorScheme.primary
                        )
                    }
                }
            }
        }
    }

    fullScreenPhotoBitmap?.let { previewBitmap ->
        Dialog(
            onDismissRequest = { fullScreenPhotoBitmap = null },
            properties = DialogProperties(usePlatformDefaultWidth = false)
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.94f))
                    .clickable { fullScreenPhotoBitmap = null }
                    .testTag("chat_photo_fullscreen_dialog"),
                contentAlignment = Alignment.Center
            ) {
                Image(
                    bitmap = previewBitmap.asImageBitmap(),
                    contentDescription = "Full photo preview",
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    contentScale = ContentScale.Fit
                )
                IconButton(
                    onClick = { fullScreenPhotoBitmap = null },
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(16.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.6f))
                        .testTag("chat_photo_fullscreen_close")
                ) {
                    Icon(
                        imageVector = Icons.Filled.Close,
                        contentDescription = stringResource(R.string.chat_close_photo),
                        tint = Color.White
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
private fun MessageBubble(
    message: ChatMessage,
    currentUserId: String,
    isMine: Boolean,
    isCopied: Boolean = false,
    showReactionPicker: Boolean = false,
    senderIsOnline: Boolean,
    senderPhotoUrl: String? = null,
    senderAvatarBase64: String? = null,
    onAvatarClick: (() -> Unit)? = null,
    onCopyText: (String) -> Unit = {},
    onToggleReactionPicker: () -> Unit = {},
    onSelectReaction: (String) -> Unit = {},
    onImageClick: (Bitmap) -> Unit = {},
    onPlayVoice: () -> Unit
) {
    val haptics = LocalHapticFeedback.current
    val copyableText = message.text.trim()
    val reactionSummaries = remember(message.reactions, currentUserId) {
        summarizeMessageReactions(message.reactions, currentUserId)
    }

    if (message.messageType == "call_event") {
        Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Surface(
                color = MaterialTheme.colorScheme.secondaryContainer,
                shape = RoundedCornerShape(50),
                modifier = Modifier.combinedClickable(
                    onLongClick = {
                        if (copyableText.isNotEmpty()) {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            onCopyText(copyableText)
                        }
                    },
                    onClick = {}
                )
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.Filled.VideoCall, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(message.text, style = MaterialTheme.typography.labelMedium)
                }
            }
        }
        return
    }

    val bubbleColor = if (isMine) {
        MaterialTheme.colorScheme.primaryContainer
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    val contentColor = if (isMine) {
        MaterialTheme.colorScheme.onPrimaryContainer
    } else {
        MaterialTheme.colorScheme.onSurface
    }

    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = if (isMine) Alignment.End else Alignment.Start
    ) {
        AnimatedVisibility(
            visible = showReactionPicker,
            enter = fadeIn() + scaleIn(initialScale = 0.88f, animationSpec = spring()),
            exit = fadeOut() + scaleOut(targetScale = 0.9f)
        ) {
            Surface(
                color = MaterialTheme.colorScheme.surfaceContainerHigh,
                tonalElevation = 6.dp,
                shadowElevation = 6.dp,
                shape = RoundedCornerShape(50),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                modifier = Modifier
                    .padding(bottom = 6.dp, start = if (isMine) 24.dp else 40.dp, end = if (isMine) 0.dp else 16.dp)
                    .testTag("reaction_picker_${message.id}")
            ) {
                Row(
                    modifier = Modifier
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    CHAT_REACTION_EMOJIS.forEachIndexed { idx, emoji ->
                        val isActive = reactionSummaries.any { it.emoji == emoji && it.reactedByMe }
                        val pickCd = stringResource(R.string.chat_pick_reaction_cd, emoji)
                        Surface(
                            onClick = {
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                onSelectReaction(emoji)
                            },
                            shape = CircleShape,
                            color = if (isActive) {
                                MaterialTheme.colorScheme.primary.copy(alpha = 0.22f)
                            } else {
                                Color.Transparent
                            },
                            border = if (isActive) {
                                BorderStroke(1.dp, MaterialTheme.colorScheme.primary)
                            } else {
                                null
                            },
                            modifier = Modifier
                                .size(38.dp)
                                .semantics { contentDescription = pickCd }
                                .testTag("reaction_option_${message.id}_$idx")
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(text = emoji, fontSize = 18.sp)
                            }
                        }
                    }
                    if (copyableText.isNotEmpty()) {
                        IconButton(
                            onClick = {
                                onCopyText(copyableText)
                                onToggleReactionPicker()
                            },
                            modifier = Modifier
                                .size(36.dp)
                                .testTag("reaction_picker_copy_${message.id}")
                        ) {
                            Icon(
                                imageVector = Icons.Filled.ContentCopy,
                                contentDescription = stringResource(R.string.chat_copy_message),
                                modifier = Modifier.size(16.dp),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = if (isMine) Arrangement.End else Arrangement.Start,
            verticalAlignment = Alignment.Bottom
        ) {
            if (!isMine) {
                UserAvatarWithStatus(
                    displayName = message.senderName,
                    isOnline = senderIsOnline,
                    avatarSize = 32.dp,
                    photoUrl = senderPhotoUrl,
                    avatarBase64 = senderAvatarBase64,
                    onClick = onAvatarClick,
                    indicatorTestTag = "message_avatar_online_indicator_${message.id}"
                )
                Spacer(modifier = Modifier.width(8.dp))
            }

            Surface(
                color = bubbleColor,
                shape = RoundedCornerShape(
                    topStart = 18.dp,
                    topEnd = 18.dp,
                    bottomStart = if (isMine) 18.dp else 4.dp,
                    bottomEnd = if (isMine) 4.dp else 18.dp
                ),
                modifier = Modifier
                    .widthIn(max = 276.dp)
                    .combinedClickable(
                        onLongClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            onToggleReactionPicker()
                        },
                        onClick = {}
                    )
                    .testTag("message_bubble_${message.id}")
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    if (!isMine) {
                        Text(
                            text = message.senderName,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary
                        )
                        Spacer(modifier = Modifier.height(2.dp))
                    }
                    val hasImageContent = message.messageType == "image" || !message.imageBase64.isNullOrBlank()
                    if (hasImageContent) {
                        val bmp = remember(message.imageBase64) { decodeBase64ToBitmap(message.imageBase64) }
                        if (bmp != null) {
                            Image(
                                bitmap = bmp.asImageBitmap(),
                                contentDescription = "Shared photo",
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 140.dp, max = 220.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable { onImageClick(bmp) }
                                    .testTag("message_image_${message.id}"),
                                contentScale = ContentScale.Crop
                            )
                            Spacer(modifier = Modifier.height(6.dp))
                        } else if (message.messageType == "image") {
                            Surface(
                                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.55f),
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Filled.Image,
                                        contentDescription = null,
                                        tint = contentColor.copy(alpha = 0.7f),
                                        modifier = Modifier.size(18.dp)
                                    )
                                    Text(
                                        text = stringResource(R.string.chat_photo_unavailable),
                                        style = MaterialTheme.typography.labelMedium,
                                        color = contentColor.copy(alpha = 0.8f)
                                    )
                                }
                            }
                            Spacer(modifier = Modifier.height(6.dp))
                        }
                    }
                    if (message.messageType == "voice") {
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(10.dp))
                                .clickable(onClick = onPlayVoice)
                                .padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(Icons.Filled.PlayArrow, contentDescription = "Play voice note", tint = contentColor)
                            Icon(Icons.Filled.GraphicEq, contentDescription = null, tint = contentColor)
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = formatDuration(message.voiceDurationSec ?: 1L),
                                style = MaterialTheme.typography.labelMedium,
                                color = contentColor
                            )
                        }
                    } else if (message.text.isNotBlank()) {
                        SelectionContainer {
                            Text(
                                text = message.text,
                                style = MaterialTheme.typography.bodyMedium,
                                color = contentColor
                            )
                        }
                    }

                    Row(
                        modifier = Modifier
                            .align(Alignment.End)
                            .padding(top = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(onClick = onToggleReactionPicker)
                                .padding(horizontal = 6.dp, vertical = 2.dp)
                                .testTag("react_message_${message.id}"),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Filled.AddReaction,
                                contentDescription = stringResource(R.string.chat_add_reaction),
                                tint = if (showReactionPicker) {
                                    MaterialTheme.colorScheme.primary
                                } else {
                                    contentColor.copy(alpha = 0.65f)
                                },
                                modifier = Modifier.size(14.dp)
                            )
                        }
                        if (copyableText.isNotEmpty()) {
                            Row(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable { onCopyText(copyableText) }
                                    .padding(horizontal = 6.dp, vertical = 2.dp)
                                    .testTag("copy_message_${message.id}"),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Icon(
                                    imageVector = if (isCopied) Icons.Filled.Check else Icons.Filled.ContentCopy,
                                    contentDescription = stringResource(R.string.chat_copy_message),
                                    tint = if (isCopied) {
                                        MaterialTheme.colorScheme.primary
                                    } else {
                                        contentColor.copy(alpha = 0.65f)
                                    },
                                    modifier = Modifier.size(13.dp)
                                )
                                if (isCopied) {
                                    Text(
                                        text = "Copied",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.primary
                                    )
                                }
                            }
                        }
                        if (isMine) {
                            Icon(
                                imageVector = Icons.Filled.DoneAll,
                                contentDescription = if (message.isRead) "Read" else "Sent",
                                tint = if (message.isRead) MaterialTheme.colorScheme.primary else contentColor.copy(alpha = 0.6f),
                                modifier = Modifier.size(14.dp)
                            )
                        }
                    }
                }
            }
        }

        if (reactionSummaries.isNotEmpty()) {
            FlowRow(
                modifier = Modifier
                    .padding(top = 4.dp, start = if (isMine) 24.dp else 40.dp, end = if (isMine) 4.dp else 16.dp)
                    .testTag("reaction_chips_${message.id}"),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                reactionSummaries.forEach { summary ->
                    ReactionChip(
                        messageId = message.id,
                        summary = summary,
                        onClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            onSelectReaction(summary.emoji)
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun ReactionChip(
    messageId: String,
    summary: MessageReactionSummary,
    onClick: () -> Unit
) {
    val toggleCd = stringResource(R.string.chat_toggle_reaction_cd, summary.emoji, summary.count)
    val chipIndex = CHAT_REACTION_EMOJIS.indexOf(summary.emoji).coerceAtLeast(0)
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(50),
        color = if (summary.reactedByMe) {
            MaterialTheme.colorScheme.primaryContainer
        } else {
            MaterialTheme.colorScheme.surfaceContainerHigh
        },
        border = BorderStroke(
            width = 1.dp,
            color = if (summary.reactedByMe) {
                MaterialTheme.colorScheme.primary
            } else {
                MaterialTheme.colorScheme.outlineVariant
            }
        ),
        modifier = Modifier
            .semantics { contentDescription = toggleCd }
            .testTag("reaction_chip_${messageId}_$chipIndex")
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text(text = summary.emoji, fontSize = 13.sp)
            Text(
                text = summary.count.toString(),
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                color = if (summary.reactedByMe) {
                    MaterialTheme.colorScheme.onPrimaryContainer
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                }
            )
        }
    }
}

@Composable
private fun NewChatDialog(
    creators: List<CreatorProfile>,
    nowMillis: Long,
    onDismiss: () -> Unit,
    onCreate: (title: String, selectedCreators: List<CreatorProfile>) -> Unit
) {
    var title by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    val selectedIds = remember { mutableStateListOf<String>() }
    val filteredCreators = remember(creators, search) {
        val q = search.trim().lowercase()
        if (q.isEmpty()) creators
        else creators.filter {
            it.displayName.lowercase().contains(q) || it.handle.lowercase().contains(q)
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("New Conversation") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Room / Thread Title") },
                    placeholder = { Text("e.g., Production Crew") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("new_chat_title_input")
                )
                if (creators.isNotEmpty()) {
                    OutlinedTextField(
                        value = search,
                        onValueChange = { search = it },
                        label = { Text("Find Account / Creator") },
                        placeholder = { Text("Search name or @handle") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("new_chat_people_search")
                    )
                    Text("Accounts (${filteredCreators.size})", style = MaterialTheme.typography.labelLarge)
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 220.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp)
                    ) {
                        items(filteredCreators, key = { it.userId }) { creator ->
                            val checked = creator.userId in selectedIds
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        if (checked) selectedIds.remove(creator.userId)
                                        else selectedIds.add(creator.userId)
                                    },
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Checkbox(
                                    checked = checked,
                                    onCheckedChange = {
                                        if (it) selectedIds.add(creator.userId)
                                        else selectedIds.remove(creator.userId)
                                    }
                                )
                                UserAvatarWithStatus(
                                    displayName = creator.displayName,
                                    isOnline = creator.isRecentlyOnline(nowMillis),
                                    avatarSize = 30.dp,
                                    photoUrl = creator.photoUrl,
                                    avatarBase64 = creator.avatarBase64,
                                    indicatorTestTag = "new_chat_avatar_online_${creator.userId}"
                                )
                                Spacer(modifier = Modifier.width(8.dp))
                                Text("${creator.displayName} (@${creator.handle})", style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                } else {
                    Text(
                        text = "No other accounts signed in yet — create a Studio Notes room or wait for another account to sign in.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val chosen = creators.filter { it.userId in selectedIds }
                    onCreate(title, chosen)
                },
                modifier = Modifier.testTag("create_chat_confirm_button")
            ) {
                Text("Start Chat")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        }
    )
}
