import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKGROUND_MUSIC_TRACKS,
  DEFAULT_BACKGROUND_MUSIC_VOLUME,
  clampBackgroundMusicVolume,
  formatBackgroundMusicBadge,
  resolveBackgroundMusicTrack
} from "../src/backgroundMusic.ts";

test("BACKGROUND_MUSIC_TRACKS exposes curated studio tracks with valid musical metadata", () => {
  assert.ok(BACKGROUND_MUSIC_TRACKS.length >= 6);
  const ids = new Set(BACKGROUND_MUSIC_TRACKS.map((t) => t.id));
  assert.equal(ids.size, BACKGROUND_MUSIC_TRACKS.length);
  for (const track of BACKGROUND_MUSIC_TRACKS) {
    assert.ok(track.title.length > 0);
    assert.ok(track.bpm >= 60 && track.bpm <= 160);
    assert.ok(track.rootHz > 100);
    assert.ok(track.chordProgression.length >= 4);
  }
});

test("resolveBackgroundMusicTrack normalizes IDs and handles none or unknown values", () => {
  assert.equal(resolveBackgroundMusicTrack(null), null);
  assert.equal(resolveBackgroundMusicTrack(""), null);
  assert.equal(resolveBackgroundMusicTrack("none"), null);
  assert.equal(resolveBackgroundMusicTrack("  NONE "), null);
  assert.equal(resolveBackgroundMusicTrack("unknown_track"), null);

  const lofi = resolveBackgroundMusicTrack("  LOFI_STUDIO ");
  assert.ok(lofi !== null);
  assert.equal(lofi.id, "lofi_studio");
  assert.equal(lofi.title, "Lo-Fi Studio Beat");
});

test("clampBackgroundMusicVolume falls back to default and clamps 0..100", () => {
  assert.equal(clampBackgroundMusicVolume(null), DEFAULT_BACKGROUND_MUSIC_VOLUME);
  assert.equal(clampBackgroundMusicVolume(undefined), DEFAULT_BACKGROUND_MUSIC_VOLUME);
  assert.equal(clampBackgroundMusicVolume(Number.NaN), DEFAULT_BACKGROUND_MUSIC_VOLUME);
  assert.equal(clampBackgroundMusicVolume(-10), 0);
  assert.equal(clampBackgroundMusicVolume(150), 100);
  assert.equal(clampBackgroundMusicVolume(42.6), 43);
});

test("formatBackgroundMusicBadge formats track title and clamped volume", () => {
  assert.equal(formatBackgroundMusicBadge(null, 50), "");
  assert.equal(formatBackgroundMusicBadge("none", 50), "");
  assert.equal(formatBackgroundMusicBadge("synthwave_pulse", 65), "Synthwave Pulse · 65%");
  assert.equal(formatBackgroundMusicBadge("ambient_pad", null), `Ambient Horizon · ${DEFAULT_BACKGROUND_MUSIC_VOLUME}%`);
});
