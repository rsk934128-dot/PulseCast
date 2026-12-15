import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDisplayMediaConstraints,
  formatScreenShareStatusBadge,
  isDisplayMediaSupported,
  resolvePostScreenShareVideoTrack,
  shouldShowRemoteVideo
} from "../src/screenShare.ts";

test("isDisplayMediaSupported detects navigator getDisplayMedia support cleanly", () => {
  assert.equal(isDisplayMediaSupported(undefined), false);
  assert.equal(isDisplayMediaSupported({}), false);
  assert.equal(isDisplayMediaSupported({ mediaDevices: {} }), false);
  assert.equal(
    isDisplayMediaSupported({ mediaDevices: { getDisplayMedia: () => Promise.resolve(null) } }),
    true
  );
});

test("buildDisplayMediaConstraints includes 30fps ideal video and requested audio flag", () => {
  const withAudio = buildDisplayMediaConstraints(true);
  assert.equal(withAudio.audio, true);
  assert.deepEqual(withAudio.video, { frameRate: { ideal: 30, max: 30 } });

  const videoOnly = buildDisplayMediaConstraints(false);
  assert.equal(videoOnly.audio, false);
  assert.deepEqual(videoOnly.video, { frameRate: { ideal: 30, max: 30 } });
});

test("shouldShowRemoteVideo hides muted tracks to prevent frozen frame after screen share stops", () => {
  assert.equal(
    shouldShowRemoteVideo(
      [{ kind: "video", readyState: "live", muted: true }],
      [
        {
          currentDirection: "recvonly",
          receiver: { track: { kind: "video", readyState: "live", muted: true } }
        }
      ]
    ),
    false
  );

  assert.equal(
    shouldShowRemoteVideo(
      [{ kind: "video", readyState: "live", muted: false }],
      [
        {
          currentDirection: "inactive",
          receiver: { track: { kind: "video", readyState: "live", muted: false } }
        }
      ]
    ),
    true
  );

  assert.equal(
    shouldShowRemoteVideo(
      [],
      [
        {
          currentDirection: "recvonly",
          receiver: { track: { kind: "video", readyState: "live", muted: false } }
        }
      ]
    ),
    true
  );

  assert.equal(
    shouldShowRemoteVideo(
      [{ kind: "video", readyState: "ended", muted: false }],
      [
        {
          currentDirection: "sendonly",
          receiver: { track: { kind: "video", readyState: "live", muted: false } }
        }
      ]
    ),
    false
  );
});

test("resolvePostScreenShareVideoTrack restores camera only on non-audio calls with camera on", () => {
  const camTrack = { kind: "video", readyState: "live", enabled: true };
  const endedTrack = { kind: "video", readyState: "ended", enabled: true };

  assert.equal(
    resolvePostScreenShareVideoTrack({
      callType: "audio",
      cameraOff: false,
      cameraTracks: [camTrack]
    }),
    null
  );

  assert.equal(
    resolvePostScreenShareVideoTrack({
      callType: "video",
      cameraOff: true,
      cameraTracks: [camTrack]
    }),
    null
  );

  assert.equal(
    resolvePostScreenShareVideoTrack({
      callType: "video",
      cameraOff: false,
      cameraTracks: [endedTrack]
    }),
    null
  );

  assert.equal(
    resolvePostScreenShareVideoTrack({
      callType: "group",
      cameraOff: false,
      cameraTracks: [endedTrack, camTrack]
    }),
    camTrack
  );
});

test("formatScreenShareStatusBadge returns clear status label for stage and header badges", () => {
  assert.equal(formatScreenShareStatusBadge(false, false), "");
  assert.equal(formatScreenShareStatusBadge(false, true), "");
  assert.equal(formatScreenShareStatusBadge(true, false), "Sharing Screen");
  assert.equal(formatScreenShareStatusBadge(true, true), "Sharing Screen + Audio");
});
