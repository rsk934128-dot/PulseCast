import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_MIC_PROCESSING_SETTINGS,
  buildMicAudioConstraints,
  formatMicProcessingStatusBadge,
  getSupportedAudioProcessingCapabilities,
  needsAudioTrackConstraintReacquire
} from "../src/audioProcessing.ts";

test("buildMicAudioConstraints preserves noiseSuppression, echoCancellation, and autoGainControl flags", () => {
  assert.deepEqual(buildMicAudioConstraints(DEFAULT_MIC_PROCESSING_SETTINGS), {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true
  });

  assert.deepEqual(
    buildMicAudioConstraints({
      noiseSuppression: false,
      echoCancellation: true,
      autoGainControl: false
    }),
    {
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: false
    }
  );
});

test("getSupportedAudioProcessingCapabilities detects explicit false constraints and defaults safely", () => {
  assert.deepEqual(getSupportedAudioProcessingCapabilities(undefined), {
    noiseSuppression: true,
    echoCancellation: true
  });

  assert.deepEqual(
    getSupportedAudioProcessingCapabilities({
      getSupportedConstraints: () => ({
        noiseSuppression: false,
        echoCancellation: true
      })
    }),
    {
      noiseSuppression: false,
      echoCancellation: true
    }
  );
});

test("needsAudioTrackConstraintReacquire flags mismatches between requested and applied track settings", () => {
  assert.equal(
    needsAudioTrackConstraintReacquire(
      { noiseSuppression: false, echoCancellation: true },
      null
    ),
    false
  );
  assert.equal(
    needsAudioTrackConstraintReacquire(
      { noiseSuppression: false, echoCancellation: true },
      { noiseSuppression: false, echoCancellation: true }
    ),
    false
  );
  assert.equal(
    needsAudioTrackConstraintReacquire(
      { noiseSuppression: false, echoCancellation: true },
      { noiseSuppression: true, echoCancellation: true }
    ),
    true
  );
  assert.equal(
    needsAudioTrackConstraintReacquire(
      { noiseSuppression: true, echoCancellation: false },
      { noiseSuppression: true, echoCancellation: true }
    ),
    true
  );
});

test("formatMicProcessingStatusBadge summarizes active DSP states cleanly", () => {
  assert.equal(
    formatMicProcessingStatusBadge({ noiseSuppression: true, echoCancellation: true }),
    "Noise Suppression + Echo Cancel"
  );
  assert.equal(
    formatMicProcessingStatusBadge({ noiseSuppression: true, echoCancellation: false }),
    "Noise Suppression On"
  );
  assert.equal(
    formatMicProcessingStatusBadge({ noiseSuppression: false, echoCancellation: true }),
    "Echo Cancellation On"
  );
  assert.equal(
    formatMicProcessingStatusBadge({ noiseSuppression: false, echoCancellation: false }),
    "Raw Mic (DSP Off)"
  );
});
