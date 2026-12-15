package com.example.media

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.PI
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

const val DEFAULT_BACKGROUND_MUSIC_VOLUME = 35

data class BackgroundMusicTrack(
    val id: String,
    val title: String,
    val mood: String,
    val bpm: Int,
    val rootHz: Double,
    val chordProgression: List<List<Int>>
)

val BACKGROUND_MUSIC_TRACKS: List<BackgroundMusicTrack> = listOf(
    BackgroundMusicTrack(
        id = "lofi_studio",
        title = "Lo-Fi Studio Beat",
        mood = "Chill",
        bpm = 82,
        rootHz = 220.0,
        chordProgression = listOf(
            listOf(0, 3, 7, 10),
            listOf(-5, -2, 2, 5),
            listOf(-7, -3, 0, 4),
            listOf(-4, 0, 3, 7)
        )
    ),
    BackgroundMusicTrack(
        id = "synthwave_pulse",
        title = "Synthwave Pulse",
        mood = "Neon",
        bpm = 108,
        rootHz = 196.0,
        chordProgression = listOf(
            listOf(0, 3, 7, 12),
            listOf(-4, 0, 3, 8),
            listOf(-2, 2, 5, 10),
            listOf(-5, -1, 2, 7)
        )
    ),
    BackgroundMusicTrack(
        id = "ambient_pad",
        title = "Ambient Horizon",
        mood = "Atmosphere",
        bpm = 70,
        rootHz = 261.63,
        chordProgression = listOf(
            listOf(0, 4, 7, 11),
            listOf(-3, 0, 4, 7),
            listOf(-7, -3, 0, 4),
            listOf(-5, -1, 2, 7)
        )
    ),
    BackgroundMusicTrack(
        id = "acoustic_chill",
        title = "Acoustic Chill",
        mood = "Warm",
        bpm = 92,
        rootHz = 293.66,
        chordProgression = listOf(
            listOf(0, 4, 7, 12),
            listOf(-5, -1, 2, 7),
            listOf(-3, 0, 4, 7),
            listOf(-7, -3, 0, 4)
        )
    ),
    BackgroundMusicTrack(
        id = "podcast_groove",
        title = "Podcast Intro Groove",
        mood = "Talk",
        bpm = 100,
        rootHz = 174.61,
        chordProgression = listOf(
            listOf(0, 3, 7, 10),
            listOf(5, 8, 12, 15),
            listOf(3, 7, 10, 14),
            listOf(-2, 2, 5, 9)
        )
    ),
    BackgroundMusicTrack(
        id = "upbeat_vlog",
        title = "Upbeat Vlog Tempo",
        mood = "Energy",
        bpm = 118,
        rootHz = 246.94,
        chordProgression = listOf(
            listOf(0, 4, 7, 11),
            listOf(-5, -1, 2, 6),
            listOf(-3, 1, 4, 9),
            listOf(-7, -3, 0, 4)
        )
    )
)

fun resolveBackgroundMusicTrack(trackId: String?): BackgroundMusicTrack? {
    val clean = trackId?.trim()?.lowercase().orEmpty()
    if (clean.isEmpty() || clean == "none") return null
    return BACKGROUND_MUSIC_TRACKS.firstOrNull { it.id == clean }
}

fun clampBackgroundMusicVolume(volume: Int?): Int {
    val raw = volume ?: DEFAULT_BACKGROUND_MUSIC_VOLUME
    return raw.coerceIn(0, 100)
}

fun formatBackgroundMusicBadge(trackId: String?, volume: Int?): String {
    val track = resolveBackgroundMusicTrack(trackId) ?: return ""
    return "${track.title} · ${clampBackgroundMusicVolume(volume)}%"
}

internal fun synthesizeMusicBarSamples(
    track: BackgroundMusicTrack,
    sampleRate: Int = 22050,
    volumePct: Int = DEFAULT_BACKGROUND_MUSIC_VOLUME
): ShortArray {
    val barDurationSec = (60.0 / track.bpm) * 4.0
    val samplesPerBar = (barDurationSec * sampleRate).roundToInt().coerceAtLeast(1)
    val totalSamples = samplesPerBar * track.chordProgression.size
    val pcm = ShortArray(totalSamples)
    val masterAmp = (clampBackgroundMusicVolume(volumePct) / 100.0) * 0.28

    for (barIdx in track.chordProgression.indices) {
        val chord = track.chordProgression[barIdx]
        val barOffset = barIdx * samplesPerBar
        for (i in 0 until samplesPerBar) {
            val tBar = i.toDouble() / samplesPerBar
            val env = when {
                tBar < 0.08 -> tBar / 0.08
                tBar > 0.85 -> ((1.0 - tBar) / 0.15).coerceAtLeast(0.0)
                else -> 1.0
            }
            val tSec = i.toDouble() / sampleRate
            var mix = 0.0
            for (semi in chord) {
                val hz = track.rootHz * 2.0.pow(semi / 12.0)
                mix += sin(2.0 * PI * hz * tSec)
            }
            val bassHz = (track.rootHz * 0.5) * 2.0.pow(chord.first() / 12.0)
            mix += sin(2.0 * PI * bassHz * tSec) * 1.15
            val normalized = (mix / (chord.size + 1.2)) * env * masterAmp
            val sample = (normalized.coerceIn(-0.98, 0.98) * Short.MAX_VALUE).roundToInt().toShort()
            pcm[barOffset + i] = sample
        }
    }
    return pcm
}

class BackgroundMusicPlayer {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var playJob: Job? = null
    @Volatile
    private var activeTrackId: String? = null
    @Volatile
    private var currentVolumeGain: Float = 0.35f

    fun getActiveTrackId(): String? = activeTrackId

    fun play(trackId: String?, volumePct: Int = DEFAULT_BACKGROUND_MUSIC_VOLUME) {
        val track = resolveBackgroundMusicTrack(trackId)
        if (track == null) {
            stop()
            return
        }
        val clampedVol = clampBackgroundMusicVolume(volumePct)
        currentVolumeGain = clampedVol / 100f
        if (activeTrackId == track.id && playJob?.isActive == true) {
            return
        }
        stop()
        activeTrackId = track.id
        playJob = scope.launch {
            val sampleRate = 22050
            val pcmLoop = synthesizeMusicBarSamples(track, sampleRate = sampleRate, volumePct = 100)
            val minBuf = AudioTrack.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_OUT_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            ).coerceAtLeast(sampleRate / 2)

            val audioTrack = runCatching {
                AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(sampleRate)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build()
                    )
                    .setBufferSizeInBytes(minBuf)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build()
            }.getOrNull() ?: return@launch

            try {
                audioTrack.setVolume(currentVolumeGain)
                audioTrack.play()
                val chunkSize = 2048
                var cursor = 0
                while (isActive && activeTrackId == track.id) {
                    audioTrack.setVolume(currentVolumeGain)
                    val remaining = pcmLoop.size - cursor
                    val count = minOf(chunkSize, remaining)
                    audioTrack.write(pcmLoop, cursor, count)
                    cursor = if (cursor + count >= pcmLoop.size) 0 else cursor + count
                }
            } catch (_: Exception) {
                // Ignore audio output interruptions gracefully
            } finally {
                runCatching { audioTrack.stop() }
                runCatching { audioTrack.release() }
            }
        }
    }

    fun updateVolume(volumePct: Int) {
        currentVolumeGain = clampBackgroundMusicVolume(volumePct) / 100f
    }

    fun stop() {
        activeTrackId = null
        playJob?.cancel()
        playJob = null
    }

    fun release() {
        stop()
    }
}
