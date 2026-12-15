package com.example.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.media.BACKGROUND_MUSIC_TRACKS
import com.example.media.BackgroundMusicPlayer
import com.example.media.DEFAULT_BACKGROUND_MUSIC_VOLUME
import com.example.media.clampBackgroundMusicVolume
import com.example.media.resolveBackgroundMusicTrack
import kotlin.math.roundToInt

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BackgroundMusicSelector(
    selectedTrackId: String?,
    onSelectTrack: (String?) -> Unit,
    volumePct: Int = DEFAULT_BACKGROUND_MUSIC_VOLUME,
    onVolumeChange: (Int) -> Unit = {},
    enabled: Boolean = true,
    modifier: Modifier = Modifier
) {
    val activeTrack = resolveBackgroundMusicTrack(selectedTrackId)
    val clampedVolume = clampBackgroundMusicVolume(volumePct)
    val player = remember { BackgroundMusicPlayer() }
    var previewingTrackId by remember { mutableStateOf<String?>(null) }

    DisposableEffect(player) {
        onDispose {
            player.release()
        }
    }

    LaunchedEffect(clampedVolume, previewingTrackId) {
        if (previewingTrackId != null) {
            player.updateVolume(clampedVolume)
        }
    }

    LaunchedEffect(enabled) {
        if (!enabled && previewingTrackId != null) {
            player.stop()
            previewingTrackId = null
        }
    }

    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surface.copy(alpha = 0.72f),
        modifier = modifier
            .fillMaxWidth()
            .testTag("bg_music_selector")
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(
                    imageVector = Icons.Filled.MusicNote,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(18.dp)
                )
                Text(
                    text = stringResource(R.string.bg_music_section_title),
                    style = MaterialTheme.typography.titleSmall,
                    modifier = Modifier.weight(1f)
                )
                if (activeTrack != null) {
                    Text(
                        text = "${activeTrack.mood} · ${activeTrack.bpm} BPM",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                FilterChip(
                    selected = activeTrack == null,
                    onClick = {
                        if (enabled) {
                            player.stop()
                            previewingTrackId = null
                            onSelectTrack(null)
                        }
                    },
                    label = { Text(stringResource(R.string.bg_music_none)) },
                    modifier = Modifier.testTag("bg_music_chip_none")
                )

                BACKGROUND_MUSIC_TRACKS.forEach { track ->
                    val isSelected = activeTrack?.id == track.id
                    val isPreviewing = previewingTrackId == track.id
                    FilterChip(
                        selected = isSelected,
                        onClick = {
                            if (enabled) {
                                onSelectTrack(track.id)
                            }
                        },
                        label = { Text(track.title) },
                        trailingIcon = {
                            IconButton(
                                onClick = {
                                    if (!enabled) return@IconButton
                                    if (isPreviewing) {
                                        player.stop()
                                        previewingTrackId = null
                                    } else {
                                        player.play(track.id, clampedVolume)
                                        previewingTrackId = track.id
                                    }
                                },
                                modifier = Modifier
                                    .size(32.dp)
                                    .testTag("bg_music_preview_${track.id}")
                            ) {
                                Icon(
                                    imageVector = if (isPreviewing) Icons.Filled.Stop else Icons.Filled.PlayArrow,
                                    contentDescription = stringResource(
                                        if (isPreviewing) R.string.bg_music_preview_stop
                                        else R.string.bg_music_preview_start
                                    ),
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        },
                        modifier = Modifier.testTag("bg_music_chip_${track.id}")
                    )
                }
            }

            if (activeTrack != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = stringResource(R.string.bg_music_mix_label, clampedVolume),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.width(12.dp))
                    Slider(
                        value = clampedVolume.toFloat(),
                        onValueChange = { raw ->
                            if (enabled) {
                                onVolumeChange(raw.roundToInt().coerceIn(5, 100))
                            }
                        },
                        valueRange = 5f..100f,
                        enabled = enabled,
                        modifier = Modifier
                            .weight(1f)
                            .minimumInteractiveComponentSize()
                            .testTag("bg_music_volume_slider")
                    )
                }
            }
        }
    }
}
