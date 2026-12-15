import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSoftClipCurve,
  getVoiceEffectPreset,
  PitchShiftProcessor,
  summarizeAppliedVoiceEffects,
  VOICE_EFFECT_PRESETS
} from "../src/voiceEffects.ts";

test("VOICE_EFFECT_PRESETS includes Natural, Robot, Echo, Helium, Deep, and Radio with safe feedback", () => {
  const ids = VOICE_EFFECT_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, ["natural", "robot", "echo", "helium", "deep", "radio"]);

  for (const preset of VOICE_EFFECT_PRESETS) {
    assert.ok(preset.echoFeedback >= 0 && preset.echoFeedback < 0.85, `${preset.id} feedback unsafe`);
    assert.ok(preset.pitchRatio >= 0.5 && preset.pitchRatio <= 2.0, `${preset.id} pitch out of range`);
  }

  assert.ok(getVoiceEffectPreset("helium").pitchRatio > 1.3);
  assert.ok(getVoiceEffectPreset("deep").pitchRatio < 0.8);
  assert.ok(getVoiceEffectPreset("robot").ringModHz > 0);
  assert.ok(getVoiceEffectPreset("echo").echoMix > 0.4);
});

test("summarizeAppliedVoiceEffects omits natural and deduplicates mixed filters", () => {
  assert.equal(summarizeAppliedVoiceEffects([]), "");
  assert.equal(summarizeAppliedVoiceEffects(["natural", "natural"]), "");
  assert.equal(summarizeAppliedVoiceEffects(["robot"]), "Voice FX: Robot");
  assert.equal(
    summarizeAppliedVoiceEffects(["natural", "helium", "robot", "helium"]),
    "Voice FX: Helium + Robot"
  );
});

test("PitchShiftProcessor clamps ratios and passes dry audio cleanly at 1.0", () => {
  assert.equal(PitchShiftProcessor.clampRatio(0.1), 0.5);
  assert.equal(PitchShiftProcessor.clampRatio(4.0), 2.0);
  assert.equal(PitchShiftProcessor.clampRatio(Number.NaN), 1.0);

  const processor = new PitchShiftProcessor(1.0);
  const input = new Float32Array([0, 0.25, -0.5, 0.75, -0.1]);
  const output = new Float32Array(input.length);
  processor.processBlock(input, output);
  assert.deepEqual(Array.from(output), Array.from(input));
});

test("PitchShiftProcessor produces finite bounded audio for Helium and Deep shifts", () => {
  const sampleRate = 48000;
  const freq = 220;
  const input = new Float32Array(4096);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.6;
  }

  for (const ratio of [1.46, 0.72]) {
    const processor = new PitchShiftProcessor(ratio);
    const output = new Float32Array(input.length);
    processor.processBlock(input, output);

    let peak = 0;
    let energy = 0;
    for (let i = 2200; i < output.length; i++) {
      const s = output[i];
      assert.equal(Number.isFinite(s), true);
      peak = Math.max(peak, Math.abs(s));
      energy += s * s;
    }
    assert.ok(peak <= 0.65, `Peak too high (${peak}) for ratio ${ratio}`);
    assert.ok(energy > 10, `Signal dropped out (${energy}) for ratio ${ratio}`);
  }
});

test("buildSoftClipCurve creates linear ramp for zero drive and bounded waveshaper for positive drive", () => {
  const clean = buildSoftClipCurve(0, 129);
  assert.ok(Math.abs(clean[0] + 1) < 1e-6);
  assert.ok(Math.abs(clean[64]) < 1e-6);
  assert.ok(Math.abs(clean[128] - 1) < 1e-6);

  const driven = buildSoftClipCurve(24, 129);
  assert.ok(driven[0] >= -1.01 && driven[0] < -0.7);
  assert.ok(Math.abs(driven[64]) < 1e-6);
  assert.ok(driven[128] <= 1.01 && driven[128] > 0.7);
});
