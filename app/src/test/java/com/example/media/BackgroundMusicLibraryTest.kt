package com.example.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class BackgroundMusicLibraryTest {

    @Test
    fun tracksCatalog_hasUniqueValidStudioTracks() {
        assertTrue(BACKGROUND_MUSIC_TRACKS.size >= 6)
        val ids = BACKGROUND_MUSIC_TRACKS.map { it.id }.toSet()
        assertEquals(BACKGROUND_MUSIC_TRACKS.size, ids.size)
        BACKGROUND_MUSIC_TRACKS.forEach { track ->
            assertTrue(track.title.isNotBlank())
            assertTrue(track.bpm in 60..160)
            assertTrue(track.rootHz > 100.0)
            assertTrue(track.chordProgression.size >= 4)
        }
    }

    @Test
    fun resolveBackgroundMusicTrack_handlesNoneBlankUnknownAndCase() {
        assertNull(resolveBackgroundMusicTrack(null))
        assertNull(resolveBackgroundMusicTrack(""))
        assertNull(resolveBackgroundMusicTrack("none"))
        assertNull(resolveBackgroundMusicTrack("  NONE "))
        assertNull(resolveBackgroundMusicTrack("nonexistent"))

        val track = resolveBackgroundMusicTrack("  SYNTHWAVE_PULSE ")
        assertNotNull(track)
        assertEquals("synthwave_pulse", track?.id)
        assertEquals("Synthwave Pulse", track?.title)
    }

    @Test
    fun clampBackgroundMusicVolume_boundsToZeroThroughHundred() {
        assertEquals(DEFAULT_BACKGROUND_MUSIC_VOLUME, clampBackgroundMusicVolume(null))
        assertEquals(0, clampBackgroundMusicVolume(-25))
        assertEquals(100, clampBackgroundMusicVolume(250))
        assertEquals(48, clampBackgroundMusicVolume(48))
    }

    @Test
    fun formatBackgroundMusicBadge_formatsTitleAndVolume() {
        assertEquals("", formatBackgroundMusicBadge(null, 50))
        assertEquals("", formatBackgroundMusicBadge("none", 50))
        assertEquals("Lo-Fi Studio Beat · 40%", formatBackgroundMusicBadge("lofi_studio", 40))
        assertEquals(
            "Ambient Horizon · $DEFAULT_BACKGROUND_MUSIC_VOLUME%",
            formatBackgroundMusicBadge("ambient_pad", null)
        )
    }

    @Test
    fun synthesizeMusicBarSamples_generatesBoundedNonSilentPcmBuffer() {
        val track = resolveBackgroundMusicTrack("lofi_studio")!!
        val samples = synthesizeMusicBarSamples(track, sampleRate = 8000, volumePct = 80)
        assertTrue(samples.isNotEmpty())
        val maxAbs = samples.maxOf { abs(it.toInt()) }
        assertTrue("Synthesized audio should have audible energy", maxAbs > 500)
        assertTrue("Synthesized audio must stay within 16-bit PCM bounds", maxAbs <= Short.MAX_VALUE)

        val silentSamples = synthesizeMusicBarSamples(track, sampleRate = 8000, volumePct = 0)
        assertTrue(silentSamples.all { it.toInt() == 0 })
    }
}
