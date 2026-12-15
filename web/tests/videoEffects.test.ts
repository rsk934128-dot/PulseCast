import test from "node:test";
import assert from "node:assert/strict";
import {
  VIDEO_COLOR_FILTER_OPTIONS,
  VIRTUAL_BACKGROUND_OPTIONS,
  computeCoverCropRect,
  formatVideoEffectsBadge,
  isCanvasCaptureSupported,
  isVideoEffectsActive,
  resolveVideoColorFilterOption,
  resolveVirtualBackgroundOption,
  validateCustomBackgroundFile
} from "../src/videoEffects.ts";

test("VIRTUAL_BACKGROUND_OPTIONS and VIDEO_COLOR_FILTER_OPTIONS expose unique presets", () => {
  assert.ok(VIRTUAL_BACKGROUND_OPTIONS.length >= 6);
  assert.ok(VIDEO_COLOR_FILTER_OPTIONS.length >= 5);

  const bgIds = new Set(VIRTUAL_BACKGROUND_OPTIONS.map((o) => o.id));
  const filterIds = new Set(VIDEO_COLOR_FILTER_OPTIONS.map((f) => f.id));
  assert.equal(bgIds.size, VIRTUAL_BACKGROUND_OPTIONS.length);
  assert.equal(filterIds.size, VIDEO_COLOR_FILTER_OPTIONS.length);
});

test("resolveVirtualBackgroundOption and resolveVideoColorFilterOption handle fallbacks and custom", () => {
  assert.equal(resolveVirtualBackgroundOption("blur-strong").blurPx, 20);
  assert.equal(resolveVirtualBackgroundOption("custom").kind, "custom");
  assert.equal(resolveVirtualBackgroundOption("nonexistent").id, "none");

  assert.equal(resolveVideoColorFilterOption("warm").id, "warm");
  assert.equal(resolveVideoColorFilterOption("unknown").id, "natural");
});

test("isVideoEffectsActive and formatVideoEffectsBadge handle combinations cleanly", () => {
  assert.equal(
    isVideoEffectsActive({ backgroundId: "none", filterId: "natural", customImageUrl: null }),
    false
  );
  assert.equal(
    isVideoEffectsActive({ backgroundId: "custom", filterId: "natural", customImageUrl: null }),
    false
  );
  assert.equal(
    isVideoEffectsActive({
      backgroundId: "custom",
      filterId: "natural",
      customImageUrl: "blob:https://example.com/123"
    }),
    true
  );
  assert.equal(
    formatVideoEffectsBadge({ backgroundId: "blur-soft", filterId: "crisp" }),
    "Soft Blur · Crisp HD"
  );
  assert.equal(
    formatVideoEffectsBadge({ backgroundId: "none", filterId: "mono" }),
    "Cinema B&W"
  );
  assert.equal(
    formatVideoEffectsBadge({ backgroundId: "none", filterId: "natural" }),
    ""
  );
});

test("validateCustomBackgroundFile enforces image MIME type and max file size", () => {
  assert.equal(validateCustomBackgroundFile({ type: "image/png", size: 1024 }).valid, true);
  assert.equal(validateCustomBackgroundFile({ type: "video/mp4", size: 1024 }).valid, false);
  assert.equal(
    validateCustomBackgroundFile({ type: "image/jpeg", size: 15 * 1024 * 1024 }).valid,
    false
  );
});

test("computeCoverCropRect centers landscape and portrait sources cleanly", () => {
  const wideOnSquare = computeCoverCropRect(1920, 1080, 640, 640);
  assert.equal(wideOnSquare.sh, 1080);
  assert.equal(Math.round(wideOnSquare.sw), 1080);
  assert.equal(Math.round(wideOnSquare.sx), 420);

  const tallOnLandscape = computeCoverCropRect(600, 1200, 800, 400);
  assert.equal(tallOnLandscape.sw, 600);
  assert.equal(tallOnLandscape.sh, 300);
  assert.equal(tallOnLandscape.sy, 450);
});

test("isCanvasCaptureSupported detects captureStream capability safely", () => {
  assert.equal(isCanvasCaptureSupported(undefined), false);
  assert.equal(
    isCanvasCaptureSupported({ createElement: () => ({}) }),
    false
  );
  assert.equal(
    isCanvasCaptureSupported({
      createElement: () => ({ captureStream: () => ({}) })
    }),
    true
  );
});
