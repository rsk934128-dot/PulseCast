package com.example.ui.screens

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.graphics.Outline
import android.graphics.drawable.ColorDrawable
import android.media.projection.MediaProjectionManager
import android.os.SystemClock
import android.view.View
import android.view.ViewOutlineProvider
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ScreenShare
import androidx.compose.material.icons.automirrored.filled.StopScreenShare
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.AspectRatio
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.SignalCellularAlt
import androidx.compose.material.icons.filled.VideoCall
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.R
import com.example.calls.BackgroundCallReadinessCard
import com.example.calls.CallNetworkDiagnostics
import com.example.calls.CallNetworkDiagnosticsEngine
import com.example.calls.DualNetworkMetricGauges
import com.example.calls.NetworkQualityTier
import com.example.calls.RtcConnectionState
import com.example.calls.ScreenShareService
import com.example.calls.StunTurnProbeDiagnosticCard
import com.example.calls.StunTurnProbeRunner
import com.example.calls.TurnRelayConfig
import com.example.calls.WebRtcCallClient
import com.example.data.CallSession
import com.example.data.CallSignal
import com.example.media.formatDuration
import com.example.permissions.PermissionManager
import com.example.permissions.PermissionManagerScope
import com.example.permissions.PermissionRequestCard
import com.example.ui.PulseCastViewModel
import com.example.ui.UiState
import com.example.ui.components.UserAvatarWithStatus
import com.example.ui.theme.EmeraldMint
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.webrtc.EglBase
import org.webrtc.MediaStreamTrack
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack

@Composable
fun CallsScreen(
    viewModel: PulseCastViewModel,
    modifier: Modifier = Modifier,
    renderActiveCallStage: Boolean = true
) {
    val activeCall by viewModel.activeCallSession.collectAsStateWithLifecycle()
    val activeCallSignals by viewModel.activeCallSignals.collectAsStateWithLifecycle()
    val callsState by viewModel.callsState.collectAsStateWithLifecycle()
    val creatorsState by viewModel.creatorsState.collectAsStateWithLifecycle()
    val callParticipantProfiles by viewModel.callParticipantProfiles.collectAsStateWithLifecycle()
    val publicAppConfig by viewModel.publicAppConfig.collectAsStateWithLifecycle()
    val turnConfig = remember(publicAppConfig) { publicAppConfig?.toTurnRelayConfig() }
    val creatorsList = remember(creatorsState) {
        (creatorsState as? UiState.Success)?.data.orEmpty()
    }
    val creatorsById = remember(creatorsList, callParticipantProfiles) {
        buildMap {
            creatorsList.forEach { if (it.userId.isNotBlank()) put(it.userId, it) }
            putAll(callParticipantProfiles)
        }
    }
    val otherCreators = remember(creatorsList, viewModel.currentUserId) {
        creatorsList.filter { it.userId != viewModel.currentUserId }
    }
    var roomCodeInput by remember { mutableStateOf("") }
    var selectedTargetId by remember { mutableStateOf<String?>(null) }
    var pendingCallTypePrompt by remember { mutableStateOf<String?>(null) }
    val selectedTargetCreator = remember(otherCreators, selectedTargetId) {
        otherCreators.firstOrNull { it.userId == selectedTargetId }
    }
    val lobbyContext = LocalContext.current
    val probeRunner = remember(lobbyContext) { StunTurnProbeRunner(lobbyContext) }
    val probeState by probeRunner.state.collectAsStateWithLifecycle()
    DisposableEffect(probeRunner) {
        onDispose { probeRunner.dispose() }
    }

    if (pendingCallTypePrompt != null) {
        val pendingType = pendingCallTypePrompt!!
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { pendingCallTypePrompt = null },
            title = {
                Text(
                    if (pendingType == "audio") "Who do you want to call?"
                    else "Who do you want to video call?"
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Select a person below to ring their device, or start an Open Room to share the room code manually.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    otherCreators.forEach { creator ->
                        Surface(
                            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .clickable {
                                    pendingCallTypePrompt = null
                                    selectedTargetId = creator.userId
                                    viewModel.startCall(pendingType, targetCreator = creator)
                                }
                        ) {
                            Row(
                                modifier = Modifier.padding(10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                UserAvatarWithStatus(
                                    displayName = creator.displayName,
                                    isOnline = com.example.data.resolveIsUserOnline(
                                        isOnlineFlag = creator.isOnline,
                                        lastActiveAt = creator.lastActiveAt,
                                        updatedAt = creator.updatedAt
                                    ),
                                    avatarSize = 36.dp,
                                    photoUrl = creator.photoUrl,
                                    avatarBase64 = creator.avatarBase64
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(creator.displayName, style = MaterialTheme.typography.titleSmall)
                                    Text(
                                        "@${creator.handle}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.primary
                                    )
                                }
                                Icon(
                                    imageVector = if (pendingType == "audio") Icons.Filled.Call else Icons.Filled.VideoCall,
                                    contentDescription = "Ring ${creator.displayName}",
                                    tint = MaterialTheme.colorScheme.primary
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                FilledTonalButton(
                    onClick = {
                        pendingCallTypePrompt = null
                        viewModel.startCall(pendingType, targetCreator = null)
                    }
                ) {
                    Text("Open Room (Code Only)")
                }
            },
            dismissButton = {
                androidx.compose.material3.TextButton(onClick = { pendingCallTypePrompt = null }) {
                    Text("Cancel")
                }
            }
        )
    }

    if (renderActiveCallStage && activeCall != null) {
        val currentSession = activeCall!!
        val peerCreator = remember(currentSession, creatorsById, viewModel.currentUserId) {
            val peerId = currentSession.participantIds.firstOrNull { it != viewModel.currentUserId }
                ?: currentSession.hostId
            creatorsById[peerId]
        }
        ActiveCallStage(
            session = currentSession,
            currentUserId = viewModel.currentUserId,
            signals = activeCallSignals,
            onSendSignal = { recipientId, type, sdp, sdpMid, sdpMLineIndex, candidate ->
                viewModel.sendCallSignal(
                    callId = currentSession.roomCode,
                    recipientId = recipientId,
                    type = type,
                    sdp = sdp,
                    sdpMid = sdpMid,
                    sdpMLineIndex = sdpMLineIndex,
                    candidate = candidate
                )
            },
            onEndCall = { duration -> viewModel.endActiveCall(duration) },
            modifier = modifier,
            peerPhotoUrl = peerCreator?.photoUrl,
            peerAvatarBase64 = peerCreator?.avatarBase64,
            peerFallbackName = peerCreator?.displayName,
            turnConfig = turnConfig
        )
    } else {
        LazyColumn(
            modifier = modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            item {
                BackgroundCallReadinessCard()
            }
            item {
                Card(
                    shape = RoundedCornerShape(24.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.78f))
                ) {
                    Column(
                        modifier = Modifier.padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(14.dp)
                    ) {
                        Text(
                            text = "Audio & Video Studio",
                            style = MaterialTheme.typography.headlineSmall
                        )
                        Text(
                            text = "Launch a 1-to-1 call or multi-party conference room and invite peers via your room code.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )

                        val studioPermissions = listOf(
                            Manifest.permission.CAMERA,
                            Manifest.permission.RECORD_AUDIO
                        )
                        PermissionManager(
                            permissions = studioPermissions,
                            featureTitle = "Audio & Video Calling",
                            rationaleMessage = "Grant camera and microphone access to power 1-to-1 and group calls.",
                            deniedContent = { permScope ->
                                PermissionRequestCard(
                                    scope = permScope,
                                    permissions = studioPermissions,
                                    featureTitle = "Audio & Video Calling",
                                    rationaleMessage = "Grant camera and microphone access to power 1-to-1 and group calls."
                                )
                            }
                        ) { permScope ->
                            PermissionRequestCard(
                                scope = permScope,
                                permissions = studioPermissions,
                                featureTitle = "Audio & Video Calling",
                                rationaleMessage = "Grant camera and microphone access to power 1-to-1 and group calls."
                            )
                        }

                        if (otherCreators.isNotEmpty()) {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(
                                    text = if (selectedTargetCreator != null) {
                                        "Ringing: ${selectedTargetCreator.displayName}"
                                    } else {
                                        "Select a person to ring (or Open Room for code-only):"
                                    },
                                    style = MaterialTheme.typography.labelLarge,
                                    color = if (selectedTargetCreator != null) {
                                        MaterialTheme.colorScheme.primary
                                    } else {
                                        MaterialTheme.colorScheme.onSurfaceVariant
                                    }
                                )
                                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    item(key = "open_room") {
                                        androidx.compose.material3.FilterChip(
                                            selected = selectedTargetCreator == null,
                                            onClick = { selectedTargetId = null },
                                            label = { Text("Open Room (Code Only)") }
                                        )
                                    }
                                    items(otherCreators, key = { it.userId }) { creator ->
                                        val isSelected = selectedTargetId == creator.userId
                                        androidx.compose.material3.FilterChip(
                                            selected = isSelected,
                                            onClick = {
                                                selectedTargetId = if (isSelected) null else creator.userId
                                            },
                                            leadingIcon = {
                                                UserAvatarWithStatus(
                                                    displayName = creator.displayName,
                                                    isOnline = com.example.data.resolveIsUserOnline(
                                                        isOnlineFlag = creator.isOnline,
                                                        lastActiveAt = creator.lastActiveAt,
                                                        updatedAt = creator.updatedAt
                                                    ),
                                                    avatarSize = 22.dp,
                                                    photoUrl = creator.photoUrl,
                                                    avatarBase64 = creator.avatarBase64
                                                )
                                            },
                                            label = { Text(creator.displayName, maxLines = 1) }
                                        )
                                    }
                                }
                            }
                        }

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Button(
                                onClick = {
                                    if (selectedTargetCreator == null && otherCreators.isNotEmpty()) {
                                        pendingCallTypePrompt = "video"
                                    } else {
                                        viewModel.startCall("video", targetCreator = selectedTargetCreator)
                                    }
                                },
                                modifier = Modifier
                                    .weight(1f)
                                    .height(52.dp)
                                    .testTag("start_video_call_button"),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Icon(Icons.Filled.VideoCall, contentDescription = null)
                                Spacer(modifier = Modifier.width(6.dp))
                                Text(if (selectedTargetCreator != null) "Call Video" else "Video")
                            }
                            FilledTonalButton(
                                onClick = {
                                    if (selectedTargetCreator == null && otherCreators.isNotEmpty()) {
                                        pendingCallTypePrompt = "audio"
                                    } else {
                                        viewModel.startCall("audio", targetCreator = selectedTargetCreator)
                                    }
                                },
                                modifier = Modifier
                                    .weight(1f)
                                    .height(52.dp)
                                    .testTag("start_audio_call_button"),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Icon(Icons.Filled.Call, contentDescription = null)
                                Spacer(modifier = Modifier.width(6.dp))
                                Text(if (selectedTargetCreator != null) "Call Audio" else "Audio")
                            }
                        }

                        FilledTonalButton(
                            onClick = { viewModel.startCall("group", targetCreator = selectedTargetCreator) },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp)
                                .testTag("start_group_call_button"),
                            shape = RoundedCornerShape(14.dp)
                        ) {
                            Icon(Icons.Filled.Groups, contentDescription = null)
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("Start Group Conference")
                        }

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            OutlinedTextField(
                                value = roomCodeInput,
                                onValueChange = { roomCodeInput = it.uppercase() },
                                label = { Text("Room Code") },
                                placeholder = { Text("PULSE-8842") },
                                singleLine = true,
                                modifier = Modifier
                                    .weight(1f)
                                    .testTag("room_code_input")
                            )
                            Button(
                                onClick = { viewModel.joinCallByCode(roomCodeInput) },
                                modifier = Modifier
                                    .height(54.dp)
                                    .testTag("join_room_button"),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Text("Join")
                            }
                        }
                    }
                }
            }

            item {
                StunTurnProbeDiagnosticCard(
                    probeState = probeState,
                    hasTurnConfigured = turnConfig?.isConfigured == true,
                    onRunProbe = { probeRunner.startProbe(turnConfig) },
                    title = "Cross-Network STUN / TURN Diagnostic",
                    buttonTestTag = "calls_run_stun_turn_probe_button"
                )
            }

            if (otherCreators.isNotEmpty()) {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = "Call People Directly (${otherCreators.size})",
                            style = MaterialTheme.typography.titleMedium
                        )
                        LazyRow(
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            items(otherCreators, key = { it.userId }) { creator ->
                                val isOnline = com.example.data.resolveIsUserOnline(
                                    isOnlineFlag = creator.isOnline,
                                    lastActiveAt = creator.lastActiveAt,
                                    updatedAt = creator.updatedAt
                                )
                                Surface(
                                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.72f),
                                    shape = RoundedCornerShape(16.dp),
                                    modifier = Modifier
                                        .width(222.dp)
                                        .testTag("calls_creator_card_${creator.userId}")
                                ) {
                                    Column(
                                        modifier = Modifier.padding(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .clip(RoundedCornerShape(10.dp))
                                                .clickable { viewModel.openCreatorProfile(creator) }
                                                .padding(2.dp)
                                                .testTag("calls_creator_profile_${creator.userId}")
                                        ) {
                                            UserAvatarWithStatus(
                                                displayName = creator.displayName,
                                                isOnline = isOnline,
                                                avatarSize = 40.dp,
                                                photoUrl = creator.photoUrl,
                                                avatarBase64 = creator.avatarBase64
                                            )
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = creator.displayName,
                                                    style = MaterialTheme.typography.titleSmall,
                                                    maxLines = 1
                                                )
                                                Text(
                                                    text = "@${creator.handle}",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = MaterialTheme.colorScheme.primary,
                                                    maxLines = 1
                                                )
                                            }
                                        }
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            FilledTonalButton(
                                                onClick = { viewModel.startCall("audio", targetCreator = creator) },
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                                modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                                            ) {
                                                Icon(Icons.Filled.Call, contentDescription = null, modifier = Modifier.size(14.dp))
                                                Spacer(modifier = Modifier.width(4.dp))
                                                Text("Audio", style = MaterialTheme.typography.labelSmall)
                                            }
                                            Button(
                                                onClick = { viewModel.startCall("video", targetCreator = creator) },
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                                modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                                            ) {
                                                Icon(Icons.Filled.VideoCall, contentDescription = null, modifier = Modifier.size(14.dp))
                                                Spacer(modifier = Modifier.width(4.dp))
                                                Text("Video", style = MaterialTheme.typography.labelSmall)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            item {
                Text(
                    text = "Live & Recent Call Sessions",
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(top = 4.dp)
                )
            }

            when (val state = callsState) {
                UiState.Loading -> {
                    item {
                        Box(modifier = Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator()
                        }
                    }
                }
                is UiState.Error -> {
                    item {
                        Text(state.message, color = MaterialTheme.colorScheme.error)
                    }
                }
                is UiState.Success -> {
                    if (state.data.isEmpty()) {
                        item {
                            Surface(
                                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
                                shape = RoundedCornerShape(16.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = "No call sessions yet. Start an audio or video room above!",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.padding(20.dp)
                                )
                            }
                        }
                    } else {
                        items(state.data, key = { it.id }) { session ->
                            val peerId = session.participantIds.firstOrNull { it != viewModel.currentUserId }
                                ?: session.hostId
                            val peerCreator = creatorsById[peerId] ?: creatorsById[session.hostId]
                            CallHistoryRow(
                                session = session,
                                currentUserId = viewModel.currentUserId,
                                peerCreator = peerCreator,
                                onAnswer = { viewModel.acceptIncomingCall(session) },
                                onDecline = { viewModel.declineIncomingCall(session) },
                                onRejoin = {
                                    if (session.status != "ended") {
                                        viewModel.joinCallByCode(session.roomCode)
                                    }
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CallHistoryRow(
    session: CallSession,
    currentUserId: String,
    peerCreator: com.example.data.CreatorProfile? = null,
    onAnswer: () -> Unit = {},
    onDecline: () -> Unit = {},
    onRejoin: () -> Unit
) {
    val isIncomingRinging = session.status == "ringing" &&
        session.hostId.isNotBlank() &&
        session.hostId != currentUserId
    val displayPeerName = peerCreator?.displayName?.takeIf { it.isNotBlank() }
        ?: if (session.hostId != currentUserId) {
            session.hostName.ifBlank { "PulseCast Caller" }
        } else {
            session.participantNames
                ?.firstOrNull { it.isNotBlank() && !it.equals(session.hostName, ignoreCase = true) }
                ?: session.hostName.ifBlank { "PulseCast Peer" }
        }
    val isPeerOnline = peerCreator?.let {
        com.example.data.resolveIsUserOnline(
            isOnlineFlag = it.isOnline,
            lastActiveAt = it.lastActiveAt,
            updatedAt = it.updatedAt
        )
    } ?: (session.status != "ended")

    Surface(
        color = if (isIncomingRinging) {
            MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f)
        } else {
            MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f)
        },
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            UserAvatarWithStatus(
                displayName = displayPeerName,
                isOnline = isPeerOnline,
                avatarSize = 44.dp,
                isGroup = session.callType == "group",
                photoUrl = peerCreator?.photoUrl,
                avatarBase64 = peerCreator?.avatarBase64
            )
            Spacer(modifier = Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "$displayPeerName · ${session.callType.replaceFirstChar { it.uppercase() }}",
                    style = MaterialTheme.typography.titleSmall
                )
                Text(
                    text = "${session.roomCode} · ${session.status.uppercase()}",
                    style = MaterialTheme.typography.bodySmall,
                    color = if (session.status != "ended") MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            if (isIncomingRinging) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilledTonalButton(
                        onClick = onDecline,
                        colors = ButtonDefaults.filledTonalButtonColors(
                            containerColor = MaterialTheme.colorScheme.errorContainer,
                            contentColor = MaterialTheme.colorScheme.onErrorContainer
                        ),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                    ) {
                        Text("Decline")
                    }
                    Button(
                        onClick = onAnswer,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = EmeraldMint,
                            contentColor = Color(0xFF002114)
                        ),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                    ) {
                        Text("Answer")
                    }
                }
            } else if (session.status != "ended") {
                FilledTonalButton(onClick = onRejoin) {
                    Text("Join")
                }
            } else {
                Text(
                    text = formatDuration(session.durationSec),
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

@Composable
internal fun ActiveCallStage(
    session: CallSession,
    currentUserId: String = "",
    signals: List<CallSignal> = emptyList(),
    onSendSignal: suspend (
        recipientId: String,
        type: String,
        sdp: String?,
        sdpMid: String?,
        sdpMLineIndex: Int?,
        candidate: String?
    ) -> Unit = { _, _, _, _, _, _ -> },
    onEndCall: (Long) -> Unit,
    modifier: Modifier = Modifier,
    peerPhotoUrl: String? = null,
    peerAvatarBase64: String? = null,
    peerFallbackName: String? = null,
    turnConfig: TurnRelayConfig? = null,
    initialShowCrossNetworkHint: Boolean = false,
    initialShowDiagnosticsPanel: Boolean = false
) {
    var isCameraEnabled by remember(session.roomCode) { mutableStateOf(session.callType != "audio") }
    val requiredPermissions = remember(isCameraEnabled) {
        if (isCameraEnabled) {
            listOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
        } else {
            listOf(Manifest.permission.RECORD_AUDIO)
        }
    }

    PermissionManager(
        permissions = requiredPermissions,
        featureTitle = if (isCameraEnabled) "Video Call Studio" else "HD Audio Call",
        rationaleMessage = if (isCameraEnabled) {
            "Camera and microphone access are required for live video calls."
        } else {
            "Microphone access is required for live audio calls."
        },
        autoRequestOnLaunch = true,
        alwaysRenderContent = true
    ) { permScope ->
        ActiveCallStageContent(
            session = session,
            currentUserId = currentUserId,
            signals = signals,
            isCameraEnabled = isCameraEnabled,
            onToggleCamera = { isCameraEnabled = !isCameraEnabled },
            onSendSignal = onSendSignal,
            permScope = permScope,
            onEndCall = onEndCall,
            modifier = modifier,
            peerPhotoUrl = peerPhotoUrl,
            peerAvatarBase64 = peerAvatarBase64,
            peerFallbackName = peerFallbackName,
            turnConfig = turnConfig,
            initialShowCrossNetworkHint = initialShowCrossNetworkHint,
            initialShowDiagnosticsPanel = initialShowDiagnosticsPanel
        )
    }
}

@Composable
private fun ActiveCallStageContent(
    session: CallSession,
    currentUserId: String,
    signals: List<CallSignal>,
    isCameraEnabled: Boolean,
    onToggleCamera: () -> Unit,
    onSendSignal: suspend (
        recipientId: String,
        type: String,
        sdp: String?,
        sdpMid: String?,
        sdpMLineIndex: Int?,
        candidate: String?
    ) -> Unit,
    permScope: PermissionManagerScope,
    onEndCall: (Long) -> Unit,
    modifier: Modifier = Modifier,
    peerPhotoUrl: String? = null,
    peerAvatarBase64: String? = null,
    peerFallbackName: String? = null,
    turnConfig: TurnRelayConfig? = null,
    initialShowCrossNetworkHint: Boolean = false,
    initialShowDiagnosticsPanel: Boolean = false
) {
    val context = LocalContext.current
    val coroutineScope = rememberCoroutineScope()
    var activeStartedAtElapsedMs by remember(session.roomCode) {
        mutableLongStateOf(if (session.status == "active") SystemClock.elapsedRealtime() else 0L)
    }
    var isMuted by remember(session.roomCode) { mutableStateOf(false) }
    var isFrontCamera by remember(session.roomCode) { mutableStateOf(true) }
    var isSpeakerOn by remember(session.roomCode) { mutableStateOf(session.callType != "audio") }
    var fitVideoToScreen by remember(session.roomCode) { mutableStateOf(true) }

    val hasCameraPerm = permScope.hasCamera
    val hasMicPerm = permScope.hasMicrophone
    val hasAnyMediaPerm = hasMicPerm || (isCameraEnabled && hasCameraPerm)

    val rtcClient = remember(session.roomCode, currentUserId, turnConfig) {
        WebRtcCallClient(
            context = context,
            roomCode = session.roomCode,
            selfUid = currentUserId,
            initialVideoEnabled = session.callType != "audio",
            turnConfig = turnConfig,
            onSendSignal = onSendSignal
        )
    }

    DisposableEffect(rtcClient) {
        onDispose { rtcClient.dispose() }
    }

    LaunchedEffect(rtcClient, hasMicPerm, hasCameraPerm, isCameraEnabled) {
        if (hasAnyMediaPerm && currentUserId.isNotBlank()) {
            rtcClient.startIfPermitted()
            rtcClient.setMuted(isMuted)
            rtcClient.setSpeakerphone(isSpeakerOn)
            rtcClient.setCameraEnabled(isCameraEnabled && hasCameraPerm)
        }
    }

    LaunchedEffect(rtcClient, session.participantIds, session.status, hasAnyMediaPerm) {
        if (hasAnyMediaPerm && currentUserId.isNotBlank()) {
            rtcClient.syncParticipants(session.participantIds, session.status)
        }
    }

    val rtcState by rtcClient.connectionState.collectAsStateWithLifecycle()
    val localVideoTrack by rtcClient.localVideoTrack.collectAsStateWithLifecycle()
    val remoteVideoTrack by rtcClient.remoteVideoTrack.collectAsStateWithLifecycle()
    val isMediaReady by rtcClient.isMediaReady.collectAsStateWithLifecycle()
    val isScreenSharing by rtcClient.isScreenSharing.collectAsStateWithLifecycle()
    val cameraError by rtcClient.cameraError.collectAsStateWithLifecycle()
    val networkDiagnostics by rtcClient.networkDiagnostics.collectAsStateWithLifecycle()
    var showDiagnosticsPanel by remember(session.roomCode, initialShowDiagnosticsPanel) {
        mutableStateOf(initialShowDiagnosticsPanel)
    }
    var showCrossNetworkHint by remember(session.roomCode, initialShowCrossNetworkHint) {
        mutableStateOf(initialShowCrossNetworkHint)
    }

    LaunchedEffect(session.roomCode, session.status, rtcState, initialShowCrossNetworkHint) {
        if (initialShowCrossNetworkHint) {
            showCrossNetworkHint = true
        } else if (session.status == "active" &&
            (rtcState == RtcConnectionState.CONNECTING || rtcState == RtcConnectionState.RECONNECTING)
        ) {
            delay(7_000L)
            showCrossNetworkHint = true
        } else {
            showCrossNetworkHint = false
        }
    }

    val screenCaptureLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val projectionData = result.data!!
            coroutineScope.launch {
                ScreenShareService.startAndAwaitForeground(context, session.roomCode)
                val started = rtcClient.startScreenShare(projectionData)
                if (!started) {
                    ScreenShareService.stop(context)
                }
            }
        }
    }

    val toggleScreenShare = {
        if (isScreenSharing) {
            rtcClient.stopScreenShare()
        } else {
            val manager = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
            if (manager != null) {
                screenCaptureLauncher.launch(manager.createScreenCaptureIntent())
            }
        }
    }

    LaunchedEffect(rtcClient, signals, isMediaReady) {
        if (isMediaReady) {
            rtcClient.handleIncomingSignals(signals)
        }
    }

    LaunchedEffect(session.roomCode, session.status) {
        if (session.status == "active" && activeStartedAtElapsedMs == 0L) {
            activeStartedAtElapsedMs = SystemClock.elapsedRealtime()
        }
    }

    val computeElapsedSec: () -> Long = {
        val startedAt = activeStartedAtElapsedMs
        if (startedAt > 0L) {
            ((SystemClock.elapsedRealtime() - startedAt) / 1000L).coerceAtLeast(0L)
        } else {
            0L
        }
    }

    BackHandler {
        onEndCall(computeElapsedSec())
    }

    val peerDisplayName = remember(session, currentUserId, peerFallbackName) {
        peerFallbackName?.takeIf { it.isNotBlank() }
            ?: if (session.hostId != currentUserId && session.hostName.isNotBlank()) {
                session.hostName
            } else {
                session.participantNames
                    ?.firstOrNull { name -> name.isNotBlank() && !name.equals(session.hostName, ignoreCase = true) }
                    ?: session.hostName.ifBlank { "PulseCast Peer" }
            }
    }

    val liveLocalVideoTrack = localVideoTrack?.takeIf {
        runCatching { it.state() == MediaStreamTrack.State.LIVE }.getOrDefault(false)
    }
    val liveRemoteVideoTrack = remoteVideoTrack?.takeIf {
        runCatching { it.state() == MediaStreamTrack.State.LIVE }.getOrDefault(false)
    }
    val showLocalVideoSurface = (isScreenSharing || (isCameraEnabled && hasCameraPerm)) &&
        liveLocalVideoTrack != null
    val primaryVideoTrack = liveRemoteVideoTrack ?: if (showLocalVideoSurface) liveLocalVideoTrack else null
    val hasActiveVideoSurface = rtcClient.eglBase != null && primaryVideoTrack != null

    DisposableEffect(context, hasActiveVideoSurface) {
        val window = context.findActivity()?.window
        val previousBackground = window?.decorView?.background
        if (hasActiveVideoSurface && window != null) {
            runCatching { window.setBackgroundDrawable(ColorDrawable(0xFF050810.toInt())) }
        }
        onDispose {
            if (hasActiveVideoSurface && window != null) {
                runCatching { window.setBackgroundDrawable(previousBackground) }
            }
        }
    }

    Box(
        modifier = modifier
            .fillMaxSize()
            .then(
                if (hasActiveVideoSurface) {
                    Modifier.background(Color.Transparent)
                } else {
                    Modifier.background(
                        Brush.verticalGradient(
                            listOf(
                                MaterialTheme.colorScheme.background,
                                MaterialTheme.colorScheme.surfaceVariant
                            )
                        )
                    )
                }
            )
            .testTag("active_call_stage")
    ) {
        val isShowingRemote = primaryVideoTrack != null && liveRemoteVideoTrack != null
        val showLocalPip = isShowingRemote && showLocalVideoSurface &&
            liveLocalVideoTrack != null && rtcClient.eglBase != null

        when {
            primaryVideoTrack != null && rtcClient.eglBase != null -> {
                val eglContext = rtcClient.eglBase!!.eglBaseContext
                val primaryMirror = if (isShowingRemote || isScreenSharing) false else isFrontCamera
                val primaryScaling = if (fitVideoToScreen) {
                    RendererCommon.ScalingType.SCALE_ASPECT_FIT
                } else {
                    RendererCommon.ScalingType.SCALE_ASPECT_FILL
                }
                WebRtcVideoSurface(
                    videoTrack = primaryVideoTrack,
                    eglContext = eglContext,
                    mirror = primaryMirror,
                    scalingType = primaryScaling,
                    isOverlay = false,
                    modifier = Modifier
                        .fillMaxSize()
                        .testTag(if (isShowingRemote) "webrtc_remote_video_surface" else "webrtc_local_video_surface")
                )

                AnimatedVisibility(
                    visible = isShowingRemote && rtcState != RtcConnectionState.CONNECTED,
                    enter = fadeIn(),
                    exit = fadeOut(),
                    modifier = Modifier.align(Alignment.Center)
                ) {
                    Surface(
                        color = Color(0xAA0B111E),
                        shape = RoundedCornerShape(24.dp),
                        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.14f)),
                        modifier = Modifier.padding(horizontal = 32.dp)
                    ) {
                        Column(
                            modifier = Modifier.padding(horizontal = 24.dp, vertical = 20.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            UserAvatarWithStatus(
                                displayName = peerDisplayName,
                                isOnline = session.status != "ended",
                                avatarSize = 68.dp,
                                isGroup = session.callType == "group",
                                photoUrl = peerPhotoUrl,
                                avatarBase64 = peerAvatarBase64
                            )
                            Text(
                                text = peerDisplayName,
                                style = MaterialTheme.typography.titleMedium,
                                color = Color.White,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = stringResource(R.string.call_waiting_remote_video),
                                style = MaterialTheme.typography.labelMedium,
                                color = EmeraldMint
                            )
                        }
                    }
                }
            }

            else -> {
                Column(
                    modifier = Modifier
                        .align(Alignment.Center)
                        .padding(horizontal = 24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    UserAvatarWithStatus(
                        displayName = peerDisplayName,
                        isOnline = session.status != "ended",
                        avatarSize = 104.dp,
                        isGroup = session.callType == "group",
                        photoUrl = peerPhotoUrl,
                        avatarBase64 = peerAvatarBase64,
                        indicatorTestTag = "active_call_peer_avatar_indicator"
                    )
                    Text(
                        text = peerDisplayName,
                        style = MaterialTheme.typography.headlineSmall,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Text(
                        text = when {
                            cameraError != null && isCameraEnabled -> "Camera error: $cameraError"
                            isCameraEnabled && !hasCameraPerm -> "Camera permission needed for video"
                            !hasMicPerm -> "Microphone permission needed to talk"
                            isCameraEnabled && hasCameraPerm && localVideoTrack == null -> "Starting camera…"
                            session.status == "ringing" -> "Calling $peerDisplayName…"
                            session.callType == "audio" || !isCameraEnabled -> "Live Voice Call · Microphone ${if (isMuted) "Muted" else "Active"}"
                            else -> "Camera Paused"
                        },
                        style = MaterialTheme.typography.titleMedium,
                        color = if (cameraError != null && isCameraEnabled) {
                            MaterialTheme.colorScheme.error
                        } else if (session.status == "active" && !isMuted && hasMicPerm) {
                            EmeraldMint
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        }
                    )
                    if (cameraError != null && isCameraEnabled && hasCameraPerm) {
                        FilledTonalButton(
                            onClick = { rtcClient.retryCamera() },
                            modifier = Modifier.testTag("retry_camera_button")
                        ) {
                            Text("Retry Camera")
                        }
                    }
                    if ((isCameraEnabled && !hasCameraPerm) || !hasMicPerm) {
                        FilledTonalButton(
                            onClick = {
                                if (permScope.permanentlyDenied) {
                                    permScope.openAppSettings()
                                } else {
                                    permScope.requestPermissions()
                                }
                            },
                            modifier = Modifier.testTag("active_call_grant_permissions_button")
                        ) {
                            Text(
                                if (permScope.permanentlyDenied) "Open App Settings"
                                else if (isCameraEnabled) "Enable Camera & Mic"
                                else "Allow Microphone to Talk"
                            )
                        }
                    }
                }
            }
        }

        // Top Call Info Overlay & Floating Sub-Header (header pill, action buttons, cross-network card, and PiP stay cleanly separated)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .align(Alignment.TopCenter),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier.weight(1f),
                    contentAlignment = Alignment.CenterStart
                ) {
                    Surface(
                        color = Color(0xCC0B111E),
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.14f))
                    ) {
                        Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(7.dp)
                                        .clip(CircleShape)
                                        .background(
                                            if (rtcState == RtcConnectionState.CONNECTED) {
                                                EmeraldMint
                                            } else {
                                                Color(0xFFFBBF24)
                                            }
                                        )
                                )
                                Text(
                                    text = "Room ${session.roomCode}",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = Color.White,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            ActiveCallStatusLabel(
                                sessionStatus = session.status,
                                rtcState = rtcState,
                                activeStartedAtElapsedMs = activeStartedAtElapsedMs
                            )
                            val diagTint = when (networkDiagnostics.qualityTier) {
                                NetworkQualityTier.EXCELLENT,
                                NetworkQualityTier.GOOD -> EmeraldMint
                                NetworkQualityTier.FAIR,
                                NetworkQualityTier.CONNECTING -> Color(0xFFFBBF24)
                                NetworkQualityTier.POOR -> Color(0xFFF87171)
                            }
                            Surface(
                                onClick = { showDiagnosticsPanel = !showDiagnosticsPanel },
                                shape = RoundedCornerShape(999.dp),
                                color = diagTint.copy(alpha = 0.14f),
                                border = BorderStroke(1.dp, diagTint.copy(alpha = 0.36f)),
                                modifier = Modifier
                                    .padding(top = 4.dp)
                                    .minimumInteractiveComponentSize()
                                    .testTag("call_network_diagnostics_chip")
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Filled.SignalCellularAlt,
                                        contentDescription = "Toggle call network diagnostics",
                                        tint = diagTint,
                                        modifier = Modifier.size(13.dp)
                                    )
                                    Text(
                                        text = CallNetworkDiagnosticsEngine.formatCompactBadge(networkDiagnostics),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = diagTint,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                            if (isScreenSharing) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    modifier = Modifier
                                        .padding(top = 4.dp)
                                        .testTag("screen_sharing_active_badge")
                                ) {
                                    Icon(
                                        imageVector = Icons.AutoMirrored.Filled.ScreenShare,
                                        contentDescription = null,
                                        tint = EmeraldMint,
                                        modifier = Modifier.size(14.dp)
                                    )
                                    Text(
                                        text = stringResource(R.string.call_screen_share_badge),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = EmeraldMint,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                        }
                    }
                }

                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (hasActiveVideoSurface) {
                        FilledTonalIconButton(
                            onClick = { fitVideoToScreen = !fitVideoToScreen },
                            colors = IconButtonDefaults.filledTonalIconButtonColors(
                                containerColor = Color(0xCC0B111E),
                                contentColor = if (fitVideoToScreen) EmeraldMint else Color.White
                            ),
                            modifier = Modifier
                                .size(48.dp)
                                .border(1.dp, Color.White.copy(alpha = 0.16f), CircleShape)
                                .testTag("toggle_video_scaling_button")
                        ) {
                            Icon(
                                imageVector = Icons.Filled.AspectRatio,
                                contentDescription = stringResource(
                                    if (fitVideoToScreen) R.string.call_video_fill_screen
                                    else R.string.call_video_fit_screen
                                )
                            )
                        }
                    }
                    FilledTonalIconButton(
                        onClick = {
                            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                type = "text/plain"
                                putExtra(Intent.EXTRA_TEXT, "Join my PulseCast call! Room code: ${session.roomCode}")
                            }
                            context.startActivity(Intent.createChooser(shareIntent, "Invite to Call"))
                        },
                        colors = IconButtonDefaults.filledTonalIconButtonColors(
                            containerColor = Color(0xCC0B111E),
                            contentColor = Color.White
                        ),
                        modifier = Modifier
                            .size(48.dp)
                            .border(1.dp, Color.White.copy(alpha = 0.16f), CircleShape)
                            .testTag("share_room_button")
                    ) {
                        Icon(Icons.Filled.Share, contentDescription = "Share room code")
                    }
                }
            }

            if (showCrossNetworkHint || showLocalPip || showDiagnosticsPanel) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.Top
                ) {
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        horizontalAlignment = Alignment.Start
                    ) {
                        if (showDiagnosticsPanel) {
                            CallNetworkDiagnosticsCard(
                                diagnostics = networkDiagnostics,
                                hasTurnRelay = rtcClient.hasTurnRelay,
                                onRefreshIce = { rtcClient.triggerIceRestart() },
                                onDismiss = { showDiagnosticsPanel = false }
                            )
                        }
                        if (showCrossNetworkHint) {
                            Surface(
                                color = Color(0xD90F172A),
                                shape = RoundedCornerShape(18.dp),
                                border = BorderStroke(1.dp, Color(0xFFFDE68A).copy(alpha = 0.35f)),
                                modifier = Modifier.widthIn(max = 260.dp)
                            ) {
                                Column(
                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier
                                        .padding(12.dp)
                                        .testTag("cross_network_hint_box")
                                ) {
                                    if (!rtcClient.hasTurnRelay) {
                                        Text(
                                            text = stringResource(R.string.call_cross_network_relay_hint),
                                            style = MaterialTheme.typography.labelSmall,
                                            lineHeight = 16.sp,
                                            color = Color(0xFFFDE68A)
                                        )
                                    }
                                    FilledTonalButton(
                                        onClick = { rtcClient.triggerIceRestart() },
                                        shape = RoundedCornerShape(12.dp),
                                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .testTag("call_retry_network_button")
                                    ) {
                                        Icon(
                                            imageVector = Icons.Filled.Refresh,
                                            contentDescription = null,
                                            modifier = Modifier.size(15.dp)
                                        )
                                        Spacer(modifier = Modifier.width(6.dp))
                                        Text(
                                            text = stringResource(R.string.call_retry_network),
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                }
                            }
                        }
                    }

                    if (showLocalPip) {
                        val pipTrack = liveLocalVideoTrack!!
                        val eglContext = rtcClient.eglBase!!.eglBaseContext
                        Box(
                            modifier = Modifier
                                .size(width = 104.dp, height = 148.dp)
                                .clip(RoundedCornerShape(18.dp))
                                .background(Color(0xFF0E1525))
                                .border(
                                    width = 1.5.dp,
                                    color = Color.White.copy(alpha = 0.68f),
                                    shape = RoundedCornerShape(18.dp)
                                )
                                .testTag("local_video_pip_surface")
                        ) {
                            WebRtcVideoSurface(
                                videoTrack = pipTrack,
                                eglContext = eglContext,
                                mirror = if (isScreenSharing) false else isFrontCamera,
                                scalingType = RendererCommon.ScalingType.SCALE_ASPECT_FILL,
                                isOverlay = true,
                                cornerRadiusDp = 18f,
                                modifier = Modifier.fillMaxSize()
                            )
                        }
                    }
                }
            }
        }

        // Bottom Controls Bar (inset-safe two-row dock so End Call is never squeezed or blocked by system bars)
        Surface(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 14.dp),
            color = Color.Black.copy(alpha = 0.84f),
            shape = RoundedCornerShape(24.dp)
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceEvenly,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    FilledTonalIconButton(
                        onClick = {
                            if (!hasMicPerm) {
                                if (permScope.permanentlyDenied) permScope.openAppSettings()
                                else permScope.requestPermissions()
                            } else {
                                val nextMuted = !isMuted
                                isMuted = nextMuted
                                rtcClient.setMuted(nextMuted)
                            }
                        },
                        modifier = Modifier.size(48.dp).testTag("toggle_mute_button")
                    ) {
                        Icon(
                            imageVector = if (isMuted || !hasMicPerm) Icons.Filled.MicOff else Icons.Filled.Mic,
                            contentDescription = if (isMuted || !hasMicPerm) "Unmute microphone" else "Mute microphone",
                            tint = if (isMuted || !hasMicPerm) MaterialTheme.colorScheme.error else Color.White
                        )
                    }

                    FilledTonalIconButton(
                        onClick = {
                            val nextEnabled = !isCameraEnabled
                            if (nextEnabled && !hasCameraPerm) {
                                onToggleCamera()
                                if (permScope.permanentlyDenied) permScope.openAppSettings()
                                else permScope.requestPermissions()
                            } else {
                                rtcClient.setCameraEnabled(nextEnabled)
                                onToggleCamera()
                            }
                        },
                        modifier = Modifier.size(48.dp).testTag("toggle_camera_button")
                    ) {
                        Icon(
                            imageVector = if (isCameraEnabled && hasCameraPerm) Icons.Filled.Videocam else Icons.Filled.VideocamOff,
                            contentDescription = if (isCameraEnabled) "Turn camera off" else "Turn camera on"
                        )
                    }

                    FilledTonalIconButton(
                        onClick = {
                            val nextSpeaker = !isSpeakerOn
                            isSpeakerOn = nextSpeaker
                            rtcClient.setSpeakerphone(nextSpeaker)
                        },
                        modifier = Modifier.size(48.dp).testTag("toggle_speaker_button")
                    ) {
                        Icon(
                            imageVector = if (isSpeakerOn) Icons.AutoMirrored.Filled.VolumeUp else Icons.AutoMirrored.Filled.VolumeOff,
                            contentDescription = if (isSpeakerOn) "Switch to earpiece" else "Turn speakerphone on",
                            tint = if (isSpeakerOn) EmeraldMint else Color.White
                        )
                    }

                    FilledTonalIconButton(
                        onClick = { toggleScreenShare() },
                        colors = if (isScreenSharing) {
                            IconButtonDefaults.filledTonalIconButtonColors(
                                containerColor = EmeraldMint,
                                contentColor = Color(0xFF002114)
                            )
                        } else {
                            IconButtonDefaults.filledTonalIconButtonColors()
                        },
                        modifier = Modifier.size(48.dp).testTag("toggle_screen_share_button")
                    ) {
                        Icon(
                            imageVector = if (isScreenSharing) Icons.AutoMirrored.Filled.StopScreenShare else Icons.AutoMirrored.Filled.ScreenShare,
                            contentDescription = stringResource(
                                if (isScreenSharing) R.string.call_screen_share_stop else R.string.call_screen_share_start
                            )
                        )
                    }

                    if (isCameraEnabled && hasCameraPerm && !isScreenSharing) {
                        FilledTonalIconButton(
                            onClick = {
                                isFrontCamera = !isFrontCamera
                                rtcClient.switchCamera()
                            },
                            modifier = Modifier.size(48.dp).testTag("flip_camera_button")
                        ) {
                            Icon(Icons.Filled.Cameraswitch, contentDescription = "Switch front or back camera")
                        }
                    }
                }

                Button(
                    onClick = { onEndCall(computeElapsedSec()) },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.error,
                        contentColor = Color.White
                    ),
                    shape = RoundedCornerShape(18.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(52.dp)
                        .testTag("end_call_button")
                ) {
                    Icon(Icons.Filled.CallEnd, contentDescription = "End call")
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("End Call", style = MaterialTheme.typography.titleSmall)
                }
            }
        }
    }
}

@Composable
private fun CallNetworkDiagnosticsCard(
    diagnostics: CallNetworkDiagnostics,
    hasTurnRelay: Boolean,
    onRefreshIce: () -> Unit,
    onDismiss: () -> Unit
) {
    val qualityTint = when (diagnostics.qualityTier) {
        NetworkQualityTier.EXCELLENT,
        NetworkQualityTier.GOOD -> EmeraldMint
        NetworkQualityTier.FAIR,
        NetworkQualityTier.CONNECTING -> Color(0xFFFBBF24)
        NetworkQualityTier.POOR -> Color(0xFFF87171)
    }
    val candidateDetail = listOfNotNull(
        diagnostics.localCandidateType,
        diagnostics.remoteCandidateType
    ).takeIf { it.isNotEmpty() }?.joinToString("→")

    Surface(
        color = Color(0xEB0B111E),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, qualityTint.copy(alpha = 0.4f)),
        modifier = Modifier
            .widthIn(max = 260.dp)
            .testTag("call_network_diagnostics_panel")
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(4.dp),
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(
                        imageVector = Icons.Filled.SignalCellularAlt,
                        contentDescription = null,
                        tint = qualityTint,
                        modifier = Modifier.size(15.dp)
                    )
                    Text(
                        text = "Network Diagnostics",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = Color.White,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                IconButton(
                    onClick = onDismiss,
                    modifier = Modifier.testTag("diagnostics_close_button")
                ) {
                    Icon(
                        imageVector = Icons.Filled.Close,
                        contentDescription = "Close network diagnostics",
                        tint = Color.White.copy(alpha = 0.78f),
                        modifier = Modifier.size(16.dp)
                    )
                }
            }

            HorizontalDivider(color = Color.White.copy(alpha = 0.1f))

            DualNetworkMetricGauges(
                rttMs = diagnostics.rttMs,
                packetLossPct = diagnostics.packetLossPct,
                compact = true
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                DiagnosticsMetricCell(
                    label = "Route",
                    value = if (candidateDetail != null) {
                        "${CallNetworkDiagnosticsEngine.formatRouteLabel(diagnostics.routeType)} ($candidateDetail)"
                    } else {
                        CallNetworkDiagnosticsEngine.formatRouteLabel(diagnostics.routeType)
                    },
                    modifier = Modifier.weight(1f)
                )
                DiagnosticsMetricCell(
                    label = "Bitrate",
                    value = diagnostics.kbps?.let { "$it kbps" } ?: "Measuring…",
                    modifier = Modifier.weight(1f)
                )
                DiagnosticsMetricCell(
                    label = "TURN",
                    value = if (hasTurnRelay) "Ready" else "STUN only",
                    valueColor = if (hasTurnRelay) EmeraldMint else Color(0xFFFDE68A),
                    modifier = Modifier.weight(0.85f)
                )
            }

            FilledTonalButton(
                onClick = onRefreshIce,
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("diagnostics_reconnect_button")
            ) {
                Icon(
                    imageVector = Icons.Filled.Refresh,
                    contentDescription = null,
                    modifier = Modifier.size(14.dp)
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text(
                    text = "Refresh ICE",
                    style = MaterialTheme.typography.labelMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
private fun DiagnosticsMetricCell(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    valueColor: Color = Color.White
) {
    Column(modifier = modifier) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            fontSize = 10.sp,
            color = Color.White.copy(alpha = 0.62f),
            maxLines = 1
        )
        Text(
            text = value,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Medium,
            color = valueColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
private fun ActiveCallStatusLabel(
    sessionStatus: String,
    rtcState: RtcConnectionState,
    activeStartedAtElapsedMs: Long
) {
    var elapsedSec by remember(sessionStatus, activeStartedAtElapsedMs) {
        mutableLongStateOf(
            if (sessionStatus == "active" && activeStartedAtElapsedMs > 0L) {
                ((SystemClock.elapsedRealtime() - activeStartedAtElapsedMs) / 1000L).coerceAtLeast(0L)
            } else {
                0L
            }
        )
    }

    LaunchedEffect(sessionStatus, activeStartedAtElapsedMs) {
        if (sessionStatus == "active" && activeStartedAtElapsedMs > 0L) {
            while (true) {
                delay(1000L)
                elapsedSec = ((SystemClock.elapsedRealtime() - activeStartedAtElapsedMs) / 1000L).coerceAtLeast(0L)
            }
        }
    }

    val statusText = when {
        sessionStatus == "ringing" ->
            stringResource(R.string.call_status_ringing_peer)
        rtcState == RtcConnectionState.CONNECTED ->
            "${stringResource(R.string.call_status_connected_live)} · ${formatDuration(elapsedSec)}"
        rtcState == RtcConnectionState.CONNECTING ->
            "${stringResource(R.string.call_status_connecting)} · ${formatDuration(elapsedSec)}"
        rtcState == RtcConnectionState.RECONNECTING ->
            "${stringResource(R.string.call_status_reconnecting)} · ${formatDuration(elapsedSec)}"
        else ->
            "${sessionStatus.uppercase()} · ${formatDuration(elapsedSec)}"
    }

    Text(
        text = statusText,
        style = MaterialTheme.typography.labelMedium,
        color = if (rtcState == RtcConnectionState.CONNECTED || sessionStatus == "active") {
            EmeraldMint
        } else {
            MaterialTheme.colorScheme.primary
        },
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.testTag("active_call_status_label")
    )
}

private class SurfaceRenderState {
    var mirror: Boolean? = null
    var scalingType: RendererCommon.ScalingType? = null
}

@Composable
private fun WebRtcVideoSurface(
    videoTrack: VideoTrack,
    eglContext: EglBase.Context,
    mirror: Boolean,
    scalingType: RendererCommon.ScalingType,
    isOverlay: Boolean,
    modifier: Modifier = Modifier,
    cornerRadiusDp: Float = 0f
) {
    val context = LocalContext.current
    val trackIdentity = System.identityHashCode(videoTrack)
    key(eglContext, isOverlay, trackIdentity) {
        val renderState = remember { SurfaceRenderState() }
        var isInitialized by remember { mutableStateOf(false) }
        var isReleased by remember { mutableStateOf(false) }
        val renderer = remember {
            SurfaceViewRenderer(context).apply {
                if (cornerRadiusDp > 0f) {
                    val radiusPx = cornerRadiusDp * context.resources.displayMetrics.density
                    clipToOutline = true
                    outlineProvider = object : ViewOutlineProvider() {
                        override fun getOutline(view: View, outline: Outline) {
                            outline.setRoundRect(0, 0, view.width, view.height, radiusPx)
                        }
                    }
                }
                isInitialized = runCatching {
                    init(eglContext, null)
                    setScalingType(scalingType)
                    setEnableHardwareScaler(false)
                    setZOrderMediaOverlay(isOverlay)
                    true
                }.getOrDefault(false)
            }
        }

        DisposableEffect(renderer, videoTrack) {
            var sinkAttached = false
            val isTrackLive = runCatching {
                videoTrack.state() == MediaStreamTrack.State.LIVE
            }.getOrDefault(false)
            if (isInitialized && !isReleased && isTrackLive) {
                sinkAttached = runCatching {
                    videoTrack.addSink(renderer)
                    true
                }.getOrDefault(false)
            }
            onDispose {
                isReleased = true
                if (sinkAttached) {
                    runCatching { videoTrack.removeSink(renderer) }
                }
                runCatching { renderer.clearImage() }
                runCatching { renderer.release() }
            }
        }

        AndroidView(
            factory = { renderer },
            update = { view ->
                if (!isInitialized || isReleased) return@AndroidView
                if (renderState.mirror != mirror) {
                    renderState.mirror = mirror
                    runCatching { view.setMirror(mirror) }
                }
                if (renderState.scalingType != scalingType) {
                    renderState.scalingType = scalingType
                    runCatching { view.setScalingType(scalingType) }
                }
            },
            modifier = modifier
        )
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
