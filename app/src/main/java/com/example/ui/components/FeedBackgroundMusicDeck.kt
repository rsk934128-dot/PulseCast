package com.example.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.RadioButtonChecked
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.data.CallSession
import com.example.data.PublishedVideo
import com.example.media.BackgroundMusicPlayer
import com.example.media.DEFAULT_BACKGROUND_MUSIC_VOLUME
import com.example.media.clampBackgroundMusicVolume
import com.example.media.formatBackgroundMusicBadge
import com.example.media.resolveBackgroundMusicTrack

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LiveStreamStudioDeck(
    liveSessions: List<CallSession>,
    currentUserId: String,
    onStartLiveStream: (trackId: String?, volumePct: Int?) -> Unit,
    onOpenLiveSession: (CallSession) -> Unit,
    onUpdateSessionMusic: (callId: String, trackId: String?, volumePct: Int?) -> Unit,
    modifier: Modifier = Modifier
) {
    val activeSessions = remember(liveSessions) {
        liveSessions.filter { !it.status.equals("ended", ignoreCase = true) }
    }
    val livePlayer = remember { BackgroundMusicPlayer() }
    var listeningSessionId by remember { mutableStateOf<String?>(null) }
    var editingSessionId by remember { mutableStateOf<String?>(null) }
    var draftTrackId by remember { mutableStateOf<String?>(null) }
    var draftVolume by remember { mutableIntStateOf(DEFAULT_BACKGROUND_MUSIC_VOLUME) }
    var showGoLivePicker by remember { mutableStateOf(false) }
    var goLiveTrackId by remember { mutableStateOf<String?>("lofi_studio") }
    var goLiveVolume by remember { mutableIntStateOf(DEFAULT_BACKGROUND_MUSIC_VOLUME) }

    DisposableEffect(livePlayer) {
        onDispose {
            livePlayer.release()
        }
    }

    LaunchedEffect(activeSessions, listeningSessionId, editingSessionId) {
        val currentListening = listeningSessionId ?: return@LaunchedEffect
        val target = activeSessions.firstOrNull { it.id == currentListening }
        val resolved = resolveBackgroundMusicTrack(target?.backgroundTrackId)
        if (target == null || resolved == null || editingSessionId == currentListening) {
            livePlayer.stop()
            listeningSessionId = null
        } else {
            val vol = clampBackgroundMusicVolume(target.backgroundTrackVolume)
            livePlayer.play(resolved.id, vol)
            livePlayer.updateVolume(vol)
        }
    }

    Card(
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.45f)
        ),
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 4.dp)
            .testTag("live_stream_studio_deck")
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Box(
                    modifier = Modifier
                        .size(10.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.error)
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = stringResource(R.string.live_deck_title),
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = if (activeSessions.isEmpty()) {
                            stringResource(R.string.live_deck_subtitle)
                        } else {
                            "${activeSessions.size} active studio session${if (activeSessions.size == 1) "" else "s"}"
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                FilledTonalButton(
                    onClick = { showGoLivePicker = true },
                    modifier = Modifier.testTag("feed_go_live_button")
                ) {
                    Icon(Icons.Filled.RadioButtonChecked, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(stringResource(R.string.live_deck_go_live))
                }
            }

            activeSessions.forEach { session ->
                val badge = formatBackgroundMusicBadge(
                    session.backgroundTrackId,
                    session.backgroundTrackVolume
                )
                val isListening = listeningSessionId == session.id
                val isEditing = editingSessionId == session.id
                val canEdit = session.hostId == currentUserId || currentUserId in session.participantIds

                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.surface.copy(alpha = 0.92f),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("live_session_card_${session.id}")
                ) {
                    Column(
                        modifier = Modifier.padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Surface(
                                color = MaterialTheme.colorScheme.errorContainer,
                                shape = RoundedCornerShape(6.dp)
                            ) {
                                Text(
                                    text = session.status.uppercase(),
                                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                                    color = MaterialTheme.colorScheme.onErrorContainer,
                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                )
                            }
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "${session.hostName} · ${session.roomCode}",
                                    style = MaterialTheme.typography.labelLarge,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = if (badge.isNotEmpty()) "♪ $badge" else "No background music",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = if (badge.isNotEmpty()) {
                                        MaterialTheme.colorScheme.primary
                                    } else {
                                        MaterialTheme.colorScheme.onSurfaceVariant
                                    },
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }

                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            if (badge.isNotEmpty()) {
                                OutlinedButton(
                                    onClick = {
                                        if (isListening) {
                                            livePlayer.stop()
                                            listeningSessionId = null
                                        } else {
                                            val vol = clampBackgroundMusicVolume(session.backgroundTrackVolume)
                                            livePlayer.play(session.backgroundTrackId, vol)
                                            listeningSessionId = session.id
                                        }
                                    },
                                    modifier = Modifier.testTag("live_listen_button_${session.id}")
                                ) {
                                    Icon(
                                        imageVector = if (isListening) Icons.Filled.Stop else Icons.Filled.PlayArrow,
                                        contentDescription = null,
                                        modifier = Modifier.size(16.dp)
                                    )
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text(
                                        stringResource(
                                            if (isListening) R.string.live_deck_stop else R.string.live_deck_listen
                                        )
                                    )
                                }
                            }

                            if (canEdit) {
                                OutlinedButton(
                                    onClick = {
                                        if (isEditing) {
                                            editingSessionId = null
                                        } else {
                                            livePlayer.stop()
                                            listeningSessionId = null
                                            editingSessionId = session.id
                                            draftTrackId = resolveBackgroundMusicTrack(session.backgroundTrackId)?.id
                                            draftVolume = clampBackgroundMusicVolume(session.backgroundTrackVolume)
                                        }
                                    },
                                    modifier = Modifier.testTag("live_edit_music_button_${session.id}")
                                ) {
                                    Icon(Icons.Filled.MusicNote, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text(stringResource(R.string.bg_music_change_action))
                                }
                            }

                            Button(
                                onClick = {
                                    livePlayer.stop()
                                    listeningSessionId = null
                                    onOpenLiveSession(session)
                                },
                                modifier = Modifier.testTag("live_open_room_button_${session.id}")
                            ) {
                                Text(stringResource(R.string.live_deck_open_room))
                            }
                        }

                        AnimatedVisibility(visible = isEditing) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                BackgroundMusicSelector(
                                    selectedTrackId = draftTrackId,
                                    onSelectTrack = { draftTrackId = it },
                                    volumePct = draftVolume,
                                    onVolumeChange = { draftVolume = it }
                                )
                                Row(
                                    horizontalArrangement = Arrangement.End,
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    TextButton(onClick = { editingSessionId = null }) {
                                        Text(stringResource(R.string.bg_music_cancel_action))
                                    }
                                    Spacer(modifier = Modifier.width(8.dp))
                                    Button(
                                        onClick = {
                                            onUpdateSessionMusic(
                                                session.id,
                                                draftTrackId,
                                                if (draftTrackId != null) draftVolume else null
                                            )
                                            editingSessionId = null
                                        },
                                        modifier = Modifier.testTag("live_save_music_button_${session.id}")
                                    ) {
                                        Text(stringResource(R.string.bg_music_save_action))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showGoLivePicker) {
        AlertDialog(
            onDismissRequest = { showGoLivePicker = false },
            title = { Text(stringResource(R.string.live_deck_go_live)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = stringResource(R.string.live_deck_subtitle),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    BackgroundMusicSelector(
                        selectedTrackId = goLiveTrackId,
                        onSelectTrack = { goLiveTrackId = it },
                        volumePct = goLiveVolume,
                        onVolumeChange = { goLiveVolume = it }
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        showGoLivePicker = false
                        livePlayer.stop()
                        listeningSessionId = null
                        onStartLiveStream(
                            goLiveTrackId,
                            if (goLiveTrackId != null) goLiveVolume else null
                        )
                    },
                    modifier = Modifier.testTag("confirm_go_live_button")
                ) {
                    Text(stringResource(R.string.live_deck_go_live))
                }
            },
            dismissButton = {
                TextButton(onClick = { showGoLivePicker = false }) {
                    Text(stringResource(R.string.bg_music_cancel_action))
                }
            }
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun VideoDetailBackgroundMusicCard(
    video: PublishedVideo,
    isOwnedByUser: Boolean,
    isMediaPlaying: Boolean,
    onUpdateBackgroundMusic: (trackId: String?, volumePct: Int?) -> Unit,
    modifier: Modifier = Modifier
) {
    val activeTrack = resolveBackgroundMusicTrack(video.backgroundTrackId)
    val badge = formatBackgroundMusicBadge(video.backgroundTrackId, video.backgroundTrackVolume)
    if (activeTrack == null && !isOwnedByUser) {
        return
    }

    val player = remember { BackgroundMusicPlayer() }
    var isMuted by remember(video.id) { mutableStateOf(false) }
    var isEditing by remember(video.id) { mutableStateOf(false) }
    var draftTrackId by remember(video.id, video.backgroundTrackId) {
        mutableStateOf(resolveBackgroundMusicTrack(video.backgroundTrackId)?.id)
    }
    var draftVolume by remember(video.id, video.backgroundTrackVolume) {
        mutableIntStateOf(clampBackgroundMusicVolume(video.backgroundTrackVolume))
    }

    DisposableEffect(player) {
        onDispose {
            player.release()
        }
    }

    LaunchedEffect(
        activeTrack?.id,
        video.backgroundTrackVolume,
        isMediaPlaying,
        isMuted,
        isEditing
    ) {
        if (activeTrack != null && isMediaPlaying && !isMuted && !isEditing) {
            val vol = clampBackgroundMusicVolume(video.backgroundTrackVolume)
            player.play(activeTrack.id, vol)
            player.updateVolume(vol)
        } else {
            player.stop()
        }
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.45f),
        modifier = modifier
            .fillMaxWidth()
            .testTag("detail_bg_music_card")
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Icon(
                    imageVector = Icons.Filled.MusicNote,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(18.dp)
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = stringResource(R.string.bg_music_section_title),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Text(
                        text = if (badge.isNotEmpty()) badge else stringResource(R.string.bg_music_none),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                if (activeTrack != null) {
                    OutlinedButton(
                        onClick = { isMuted = !isMuted },
                        modifier = Modifier.testTag("detail_bg_music_mute_button")
                    ) {
                        Icon(
                            imageVector = if (isMuted) {
                                Icons.AutoMirrored.Filled.VolumeOff
                            } else {
                                Icons.AutoMirrored.Filled.VolumeUp
                            },
                            contentDescription = null,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            stringResource(
                                if (isMuted) R.string.bg_music_unmute else R.string.bg_music_mute
                            )
                        )
                    }
                }

                if (isOwnedByUser) {
                    OutlinedButton(
                        onClick = {
                            isEditing = !isEditing
                            if (isEditing) {
                                draftTrackId = resolveBackgroundMusicTrack(video.backgroundTrackId)?.id
                                draftVolume = clampBackgroundMusicVolume(video.backgroundTrackVolume)
                            }
                        },
                        modifier = Modifier.testTag("detail_edit_bg_music_button")
                    ) {
                        Icon(Icons.Filled.Edit, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(stringResource(R.string.bg_music_change_action))
                    }
                }
            }

            AnimatedVisibility(visible = isEditing) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    BackgroundMusicSelector(
                        selectedTrackId = draftTrackId,
                        onSelectTrack = { draftTrackId = it },
                        volumePct = draftVolume,
                        onVolumeChange = { draftVolume = it }
                    )
                    Row(
                        horizontalArrangement = Arrangement.End,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        TextButton(onClick = { isEditing = false }) {
                            Text(stringResource(R.string.bg_music_cancel_action))
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        Button(
                            onClick = {
                                onUpdateBackgroundMusic(
                                    draftTrackId,
                                    if (draftTrackId != null) draftVolume else null
                                )
                                isEditing = false
                            },
                            modifier = Modifier.testTag("detail_save_bg_music_button")
                        ) {
                            Text(stringResource(R.string.bg_music_save_action))
                        }
                    }
                }
            }
        }
    }
}
