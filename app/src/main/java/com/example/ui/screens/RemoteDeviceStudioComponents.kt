package com.example.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.Security
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.calls.RtcConnectionState
import com.example.calls.TurnRelayConfig
import com.example.calls.WebRtcCallClient
import com.example.data.CallSignal
import com.example.data.RegisteredDevice
import com.example.data.RemoteDeviceSession
import com.example.data.RemoteDeviceSignal
import com.example.data.isRecentlyOnline
import com.example.ui.theme.EmeraldMint
import org.webrtc.EglBase
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack

@Composable
internal fun AdminDeviceCard(
    device: RegisteredDevice,
    isCurrentDevice: Boolean,
    isBusy: Boolean,
    onConnectClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val isOnline = device.isRecentlyOnline()
    Card(
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.65f)
        ),
        modifier = modifier
            .fillMaxWidth()
            .testTag("admin_device_card_${device.deviceId}")
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.primaryContainer),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = if (device.platform == "web") Icons.Filled.Computer else Icons.Filled.PhoneAndroid,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onPrimaryContainer
                    )
                }
                Spacer(modifier = Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(
                            text = device.deviceName.ifBlank { "Registered Device" },
                            style = MaterialTheme.typography.titleSmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        if (isCurrentDevice) {
                            Surface(
                                color = MaterialTheme.colorScheme.secondaryContainer,
                                shape = RoundedCornerShape(6.dp)
                            ) {
                                Text(
                                    text = "This device",
                                    style = MaterialTheme.typography.labelSmall,
                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                )
                            }
                        }
                    }
                    Text(
                        text = "${device.ownerName} · ${device.ownerEmail.ifBlank { device.userId.take(10) }}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(9.dp)
                            .clip(CircleShape)
                            .background(if (isOnline) EmeraldMint else MaterialTheme.colorScheme.outline)
                    )
                    Spacer(modifier = Modifier.width(5.dp))
                    Text(
                        text = if (isOnline) "Online" else "Offline",
                        style = MaterialTheme.typography.labelSmall,
                        color = if (isOnline) EmeraldMint else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = if (device.remoteStudioReady) {
                        "${device.platform.uppercase()} · Studio requests enabled"
                    } else {
                        "${device.platform.uppercase()} · Requests paused by user"
                    },
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                Button(
                    onClick = onConnectClick,
                    enabled = !isBusy && device.remoteStudioReady,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("admin_connect_device_${device.deviceId}")
                ) {
                    Icon(Icons.Filled.Videocam, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Connect Cam & Mic")
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AdminRemoteMonitorStage(
    session: RemoteDeviceSession,
    signals: List<RemoteDeviceSignal>,
    onSendSignal: (
        type: String,
        sdp: String?,
        sdpMid: String?,
        sdpMLineIndex: Int?,
        candidate: String?
    ) -> Unit,
    onSwitchCamera: () -> Unit,
    onToggleMic: () -> Unit,
    onToggleCamera: () -> Unit,
    onEndSession: () -> Unit,
    modifier: Modifier = Modifier,
    turnConfig: TurnRelayConfig? = null
) {
    val context = LocalContext.current

    Card(
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.4f)
        ),
        modifier = modifier
            .fillMaxWidth()
            .testTag("admin_remote_monitor_stage")
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = session.targetDeviceName.ifBlank { "Remote Device" },
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = "Session ${session.sessionId} · ${session.status.replace('_', ' ').uppercase()}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                OutlinedButton(
                    onClick = onEndSession,
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                    modifier = Modifier.testTag("admin_end_remote_session_button")
                ) {
                    Icon(Icons.Filled.CallEnd, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("End")
                }
            }

            when {
                session.status == "pending_approval" -> {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                        Text(
                            text = "Waiting for the device holder to tap Allow on ${session.targetDeviceName}. Camera & microphone never activate silently.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }

                session.status == "declined" -> {
                    Text(
                        text = "The device holder declined this remote camera & microphone request.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error
                    )
                }

                session.status == "active" && session.consentGranted -> {
                    val rtcClient = remember(session.sessionId, turnConfig) {
                        WebRtcCallClient(
                            context = context,
                            roomCode = session.sessionId,
                            selfUid = "admin",
                            initialVideoEnabled = true,
                            receiveOnly = true,
                            turnConfig = turnConfig,
                            onSendSignal = { _, type, sdp, sdpMid, sdpMLineIndex, candidate ->
                                onSendSignal(type, sdp, sdpMid, sdpMLineIndex, candidate)
                            }
                        )
                    }
                    val connectionState by rtcClient.connectionState.collectAsStateWithLifecycle()
                    val remoteTrack by rtcClient.remoteVideoTrack.collectAsStateWithLifecycle()

                    DisposableEffect(rtcClient) {
                        rtcClient.startIfPermitted()
                        rtcClient.setSpeakerphone(true)
                        onDispose {
                            rtcClient.dispose()
                        }
                    }

                    LaunchedEffect(rtcClient, session.status, session.consentGranted) {
                        if (session.status == "active" && session.consentGranted) {
                            rtcClient.syncParticipants(listOf("device"), "active")
                        }
                    }

                    LaunchedEffect(signals) {
                        rtcClient.handleIncomingSignals(
                            signals.map {
                                CallSignal(
                                    id = it.id,
                                    callId = it.sessionId,
                                    senderId = it.senderRole,
                                    recipientId = it.recipientRole,
                                    type = it.type,
                                    sdp = it.sdp,
                                    sdpMid = it.sdpMid,
                                    sdpMLineIndex = it.sdpMLineIndex,
                                    candidate = it.candidate
                                )
                            }
                        )
                    }

                    val eglContext = rtcClient.eglBase?.eglBaseContext
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(230.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(Color(0xFF060913)),
                        contentAlignment = Alignment.Center
                    ) {
                        if (session.cameraEnabled && remoteTrack != null && eglContext != null) {
                            RemoteWebRtcVideoSurface(
                                videoTrack = remoteTrack!!,
                                eglContext = eglContext,
                                mirror = false,
                                modifier = Modifier.fillMaxSize()
                            )
                        } else {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Icon(
                                    imageVector = if (session.cameraEnabled) Icons.Filled.Videocam else Icons.Filled.VideocamOff,
                                    contentDescription = null,
                                    tint = Color.White.copy(alpha = 0.8f),
                                    modifier = Modifier.size(34.dp)
                                )
                                Text(
                                    text = if (!session.cameraEnabled) {
                                        "Remote camera paused by Admin"
                                    } else {
                                        when (connectionState) {
                                            RtcConnectionState.CONNECTED -> "Audio connected · Waiting for video frame"
                                            RtcConnectionState.CONNECTING -> "Connecting to remote device…"
                                            else -> "Establishing peer stream…"
                                        }
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = Color.White.copy(alpha = 0.85f)
                                )
                            }
                        }

                        Surface(
                            color = Color.Black.copy(alpha = 0.7f),
                            shape = RoundedCornerShape(999.dp),
                            modifier = Modifier
                                .align(Alignment.TopStart)
                                .padding(10.dp)
                        ) {
                            Text(
                                text = "LIVE · ${session.cameraFacing.uppercase()} CAM",
                                color = EmeraldMint,
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                            )
                        }
                    }

                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        FilledTonalButton(
                            onClick = onSwitchCamera,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("admin_remote_switch_cam_btn")
                        ) {
                            Icon(Icons.Filled.Cameraswitch, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                if (session.cameraFacing == "back") "Switch to Front" else "Switch to Back"
                            )
                        }

                        FilledTonalButton(
                            onClick = onToggleMic,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("admin_remote_toggle_mic_btn")
                        ) {
                            Icon(
                                imageVector = if (session.micEnabled) Icons.Filled.Mic else Icons.Filled.MicOff,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(if (session.micEnabled) "Mute Mic" else "Unmute Mic")
                        }

                        FilledTonalButton(
                            onClick = onToggleCamera,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("admin_remote_toggle_cam_btn")
                        ) {
                            Icon(
                                imageVector = if (session.cameraEnabled) Icons.Filled.Videocam else Icons.Filled.VideocamOff,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(if (session.cameraEnabled) "Cam Off" else "Cam On")
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun TargetRemoteConsentOverlay(
    session: RemoteDeviceSession,
    signals: List<RemoteDeviceSignal>,
    onApprove: () -> Unit,
    onDecline: () -> Unit,
    onStop: () -> Unit,
    onSendSignal: (
        type: String,
        sdp: String?,
        sdpMid: String?,
        sdpMLineIndex: Int?,
        candidate: String?
    ) -> Unit,
    modifier: Modifier = Modifier,
    turnConfig: TurnRelayConfig? = null
) {
    val context = LocalContext.current
    var permissionsGranted by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        )
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        val camOk = result[Manifest.permission.CAMERA] == true ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        val micOk = result[Manifest.permission.RECORD_AUDIO] == true ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        permissionsGranted = camOk && micOk
        if (camOk && micOk && session.status == "pending_approval") {
            onApprove()
        }
    }

    if (session.status == "pending_approval") {
        AlertDialog(
            onDismissRequest = onDecline,
            icon = {
                Icon(
                    imageVector = Icons.Filled.Security,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary
                )
            },
            title = { Text("Remote Camera & Mic Request") },
            text = {
                Text(
                    text = "${session.adminName.ifBlank { "An administrator" }} is requesting live camera and microphone control for this device (${session.targetDeviceName}). Your camera and mic will stay visibly active and you can stop sharing anytime."
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (permissionsGranted) {
                            onApprove()
                        } else {
                            permissionLauncher.launch(
                                arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
                            )
                        }
                    },
                    modifier = Modifier.testTag("remote_consent_allow_button")
                ) {
                    Text("Allow Camera & Mic")
                }
            },
            dismissButton = {
                TextButton(
                    onClick = onDecline,
                    modifier = Modifier.testTag("remote_consent_decline_button")
                ) {
                    Text("Decline")
                }
            }
        )
        return
    }

    if (session.status == "active" && session.consentGranted) {
        val rtcClient = remember(session.sessionId, turnConfig) {
            WebRtcCallClient(
                context = context,
                roomCode = session.sessionId,
                selfUid = "device",
                initialVideoEnabled = session.cameraEnabled,
                receiveOnly = false,
                initialFrontCamera = session.cameraFacing != "back",
                turnConfig = turnConfig,
                onSendSignal = { _, type, sdp, sdpMid, sdpMLineIndex, candidate ->
                    onSendSignal(type, sdp, sdpMid, sdpMLineIndex, candidate)
                }
            )
        }
        val localTrack by rtcClient.localVideoTrack.collectAsStateWithLifecycle()

        DisposableEffect(rtcClient, permissionsGranted) {
            if (permissionsGranted) {
                rtcClient.startIfPermitted()
                rtcClient.syncParticipants(listOf("admin"), "active")
            }
            onDispose {
                rtcClient.dispose()
            }
        }

        LaunchedEffect(rtcClient, session.cameraEnabled, session.micEnabled, session.cameraFacing, permissionsGranted) {
            if (!permissionsGranted) return@LaunchedEffect
            rtcClient.setMuted(!session.micEnabled)
            rtcClient.setCameraEnabled(session.cameraEnabled)
            rtcClient.setCameraFacing(session.cameraFacing != "back")
        }

        LaunchedEffect(signals) {
            rtcClient.handleIncomingSignals(
                signals.map {
                    CallSignal(
                        id = it.id,
                        callId = it.sessionId,
                        senderId = it.senderRole,
                        recipientId = it.recipientRole,
                        type = it.type,
                        sdp = it.sdp,
                        sdpMid = it.sdpMid,
                        sdpMLineIndex = it.sdpMLineIndex,
                        candidate = it.candidate
                    )
                }
            )
        }

        Box(
            modifier = modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.78f))
                .padding(16.dp),
            contentAlignment = Alignment.Center
        ) {
            Card(
                shape = RoundedCornerShape(24.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("target_remote_live_card")
            ) {
                Column(
                    modifier = Modifier.padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Surface(
                        color = MaterialTheme.colorScheme.errorContainer,
                        shape = RoundedCornerShape(999.dp)
                    ) {
                        Text(
                            text = "LIVE REMOTE STUDIO ACTIVE · ${session.adminName}",
                            color = MaterialTheme.colorScheme.onErrorContainer,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                        )
                    }

                    val eglContext = rtcClient.eglBase?.eglBaseContext
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(220.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(Color(0xFF070A12)),
                        contentAlignment = Alignment.Center
                    ) {
                        if (session.cameraEnabled && localTrack != null && eglContext != null) {
                            RemoteWebRtcVideoSurface(
                                videoTrack = localTrack!!,
                                eglContext = eglContext,
                                mirror = session.cameraFacing != "back",
                                modifier = Modifier.fillMaxSize()
                            )
                        } else {
                            Text(
                                text = if (!permissionsGranted) {
                                    "Camera & mic permission required"
                                } else if (!session.cameraEnabled) {
                                    "Camera paused by Admin"
                                } else {
                                    "Starting camera preview…"
                                },
                                color = Color.White.copy(alpha = 0.85f),
                                style = MaterialTheme.typography.bodySmall
                            )
                        }
                    }

                    Text(
                        text = "Camera: ${session.cameraFacing.uppercase()} (${if (session.cameraEnabled) "On" else "Off"}) · Mic: ${if (session.micEnabled) "On" else "Muted"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )

                    Button(
                        onClick = onStop,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = MaterialTheme.colorScheme.error,
                            contentColor = Color.White
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .testTag("target_remote_stop_button")
                    ) {
                        Icon(Icons.Filled.CallEnd, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Stop Camera & Mic Sharing")
                    }
                }
            }
        }
    }
}

private class RemoteSurfaceRenderState {
    var mirror: Boolean? = null
}

@Composable
private fun RemoteWebRtcVideoSurface(
    videoTrack: VideoTrack,
    eglContext: EglBase.Context,
    mirror: Boolean,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val trackIdentity = System.identityHashCode(videoTrack)
    androidx.compose.runtime.key(eglContext, trackIdentity) {
        val renderState = remember { RemoteSurfaceRenderState() }
        var isInitialized by remember { mutableStateOf(false) }
        var isReleased by remember { mutableStateOf(false) }
        val renderer = remember {
            SurfaceViewRenderer(context).apply {
                isInitialized = runCatching {
                    init(eglContext, null)
                    setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT)
                    setEnableHardwareScaler(false)
                    setZOrderMediaOverlay(false)
                    true
                }.getOrDefault(false)
            }
        }

        DisposableEffect(renderer, videoTrack) {
            var sinkAttached = false
            val isTrackLive = runCatching {
                videoTrack.state() == org.webrtc.MediaStreamTrack.State.LIVE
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
            },
            modifier = modifier
        )
    }
}
