export type VirtualBackgroundId =
  | "none"
  | "blur-soft"
  | "blur-strong"
  | "preset-neon"
  | "preset-office"
  | "preset-twilight"
  | "preset-mint"
  | "custom";

export type VideoColorFilterId =
  | "natural"
  | "crisp"
  | "warm"
  | "cool"
  | "mono"
  | "vintage";

export interface VirtualBackgroundOption {
  id: VirtualBackgroundId;
  label: string;
  kind: "none" | "blur" | "scene" | "custom";
  blurPx: number;
  previewGradient: string;
  palette?: [string, string, string];
}

export interface VideoColorFilterOption {
  id: VideoColorFilterId;
  label: string;
  cssFilter: string;
  tintOverlay?: string;
  swatchGradient: string;
}

export interface VideoEffectsConfig {
  backgroundId: VirtualBackgroundId;
  filterId: VideoColorFilterId;
  customImageUrl?: string | null;
}

export const VIRTUAL_BACKGROUND_OPTIONS: readonly VirtualBackgroundOption[] = [
  {
    id: "none",
    label: "Original",
    kind: "none",
    blurPx: 0,
    previewGradient: "linear-gradient(135deg, #1e293b 0%, #0f172a 100%)"
  },
  {
    id: "blur-soft",
    label: "Soft Blur",
    kind: "blur",
    blurPx: 9,
    previewGradient: "linear-gradient(135deg, rgba(56, 189, 248, 0.35), rgba(99, 102, 241, 0.35))"
  },
  {
    id: "blur-strong",
    label: "Studio Blur",
    kind: "blur",
    blurPx: 20,
    previewGradient: "linear-gradient(135deg, rgba(14, 165, 233, 0.48), rgba(139, 92, 246, 0.48))"
  },
  {
    id: "preset-neon",
    label: "Neon Studio",
    kind: "scene",
    blurPx: 0,
    previewGradient: "linear-gradient(135deg, #091326 0%, #0e7490 52%, #4c1d95 100%)",
    palette: ["#070b18", "#0891b2", "#6d28d9"]
  },
  {
    id: "preset-office",
    label: "Warm Lounge",
    kind: "scene",
    blurPx: 0,
    previewGradient: "linear-gradient(135deg, #292524 0%, #78350f 55%, #d97706 100%)",
    palette: ["#1c1917", "#78350f", "#f59e0b"]
  },
  {
    id: "preset-twilight",
    label: "Twilight Bokeh",
    kind: "scene",
    blurPx: 0,
    previewGradient: "linear-gradient(135deg, #0f172a 0%, #312e81 55%, #be185d 100%)",
    palette: ["#0f172a", "#3730a3", "#ec4899"]
  },
  {
    id: "preset-mint",
    label: "Calm Horizon",
    kind: "scene",
    blurPx: 0,
    previewGradient: "linear-gradient(135deg, #042f2e 0%, #0f766e 55%, #34d399 100%)",
    palette: ["#022c22", "#0f766e", "#34d399"]
  }
];

export const VIDEO_COLOR_FILTER_OPTIONS: readonly VideoColorFilterOption[] = [
  {
    id: "natural",
    label: "Natural",
    cssFilter: "none",
    swatchGradient: "linear-gradient(135deg, #334155 0%, #1e293b 100%)"
  },
  {
    id: "crisp",
    label: "Crisp HD",
    cssFilter: "contrast(1.09) saturate(1.14) brightness(1.04)",
    swatchGradient: "linear-gradient(135deg, #0ea5e9 0%, #38bdf8 100%)"
  },
  {
    id: "warm",
    label: "Warm Glow",
    cssFilter: "sepia(0.16) saturate(1.22) brightness(1.05) contrast(1.03)",
    tintOverlay: "rgba(251, 146, 60, 0.06)",
    swatchGradient: "linear-gradient(135deg, #f59e0b 0%, #ea580c 100%)"
  },
  {
    id: "cool",
    label: "Cool Slate",
    cssFilter: "saturate(0.92) contrast(1.08) brightness(1.04)",
    tintOverlay: "rgba(56, 189, 248, 0.09)",
    swatchGradient: "linear-gradient(135deg, #0284c7 0%, #6366f1 100%)"
  },
  {
    id: "mono",
    label: "Cinema B&W",
    cssFilter: "grayscale(1) contrast(1.16) brightness(1.04)",
    swatchGradient: "linear-gradient(135deg, #e2e8f0 0%, #334155 100%)"
  },
  {
    id: "vintage",
    label: "Retro Film",
    cssFilter: "sepia(0.32) contrast(1.08) brightness(0.98) saturate(0.9)",
    tintOverlay: "rgba(180, 83, 9, 0.06)",
    swatchGradient: "linear-gradient(135deg, #a16207 0%, #713f12 100%)"
  }
];

export function resolveVirtualBackgroundOption(
  id: string | null | undefined
): VirtualBackgroundOption {
  const normalized = (id || "none").trim() as VirtualBackgroundId;
  if (normalized === "custom") {
    return {
      id: "custom",
      label: "Custom Image",
      kind: "custom",
      blurPx: 0,
      previewGradient: "linear-gradient(135deg, #0f172a 0%, #1e293b 100%)"
    };
  }
  return (
    VIRTUAL_BACKGROUND_OPTIONS.find((item) => item.id === normalized) ||
    VIRTUAL_BACKGROUND_OPTIONS[0]
  );
}

export function resolveVideoColorFilterOption(
  id: string | null | undefined
): VideoColorFilterOption {
  const normalized = (id || "natural").trim() as VideoColorFilterId;
  return (
    VIDEO_COLOR_FILTER_OPTIONS.find((item) => item.id === normalized) ||
    VIDEO_COLOR_FILTER_OPTIONS[0]
  );
}

export function isVideoEffectsActive(config: VideoEffectsConfig): boolean {
  const bgActive =
    config.backgroundId !== "none" &&
    (config.backgroundId !== "custom" || Boolean(config.customImageUrl));
  const filterActive = config.filterId !== "natural";
  return bgActive || filterActive;
}

export function formatVideoEffectsBadge(config: VideoEffectsConfig): string {
  const parts: string[] = [];
  if (
    config.backgroundId !== "none" &&
    (config.backgroundId !== "custom" || Boolean(config.customImageUrl))
  ) {
    parts.push(resolveVirtualBackgroundOption(config.backgroundId).label);
  }
  if (config.filterId !== "natural") {
    parts.push(resolveVideoColorFilterOption(config.filterId).label);
  }
  return parts.join(" · ");
}

export function validateCustomBackgroundFile(file: {
  type?: string;
  size?: number;
}): { valid: boolean; reason?: string } {
  if (file.type && !file.type.startsWith("image/")) {
    return { valid: false, reason: "Please choose an image file (PNG, JPG, or WebP)." };
  }
  const maxBytes = 12 * 1024 * 1024;
  if (typeof file.size === "number" && file.size > maxBytes) {
    return { valid: false, reason: "Background image must be 12 MB or smaller." };
  }
  return { valid: true };
}

export function computeCoverCropRect(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number
): { sx: number; sy: number; sw: number; sh: number } {
  if (sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0 || targetHeight <= 0) {
    return { sx: 0, sy: 0, sw: Math.max(1, sourceWidth), sh: Math.max(1, sourceHeight) };
  }
  const srcRatio = sourceWidth / sourceHeight;
  const dstRatio = targetWidth / targetHeight;
  if (srcRatio > dstRatio) {
    const sw = sourceHeight * dstRatio;
    return { sx: (sourceWidth - sw) / 2, sy: 0, sw, sh: sourceHeight };
  }
  const sh = sourceWidth / dstRatio;
  return { sx: 0, sy: (sourceHeight - sh) / 2, sw: sourceWidth, sh };
}

export function isCanvasCaptureSupported(
  doc: { createElement?: (tag: string) => unknown } | undefined =
    typeof document !== "undefined" ? document : undefined
): boolean {
  if (!doc || typeof doc.createElement !== "function") return false;
  try {
    const canvas = doc.createElement("canvas") as HTMLCanvasElement & {
      mozCaptureStream?: (fps?: number) => MediaStream;
    };
    return (
      typeof canvas?.captureStream === "function" ||
      typeof canvas?.mozCaptureStream === "function"
    );
  } catch {
    return false;
  }
}

function drawPresetBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  option: VirtualBackgroundOption
) {
  const [c0, c1, c2] = option.palette || ["#090d1a", "#0e7490", "#4f46e5"];
  const baseGrad = ctx.createLinearGradient(0, 0, width, height);
  baseGrad.addColorStop(0, c0);
  baseGrad.addColorStop(0.55, c1);
  baseGrad.addColorStop(1, c2);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, width, height);

  // Soft studio bokeh highlights
  const orbs = [
    { x: width * 0.18, y: height * 0.24, r: Math.max(width, height) * 0.26, alpha: 0.2 },
    { x: width * 0.84, y: height * 0.2, r: Math.max(width, height) * 0.22, alpha: 0.18 },
    { x: width * 0.72, y: height * 0.8, r: Math.max(width, height) * 0.3, alpha: 0.15 }
  ];
  for (const orb of orbs) {
    const rad = ctx.createRadialGradient(orb.x, orb.y, 0, orb.x, orb.y, orb.r);
    rad.addColorStop(0, `rgba(255, 255, 255, ${orb.alpha})`);
    rad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, width, height);
  }
}

/**
 * Estimates whether a pixel in downsampled RGBA looks like foreground skin/face/clothing
 * compared against sampled border background colors, weighted toward a portrait head+torso anchor.
 */
function estimatePortraitAnchor(
  data: Uint8ClampedArray,
  w: number,
  h: number
): { cx: number; cy: number; bgR: number; bgG: number; bgB: number } {
  let borderR = 0;
  let borderG = 0;
  let borderB = 0;
  let borderCount = 0;

  for (let x = 0; x < w; x++) {
    for (const y of [0, 1, h - 1]) {
      const idx = (y * w + x) * 4;
      borderR += data[idx];
      borderG += data[idx + 1];
      borderB += data[idx + 2];
      borderCount++;
    }
  }
  for (let y = 2; y < h - 1; y++) {
    for (const x of [0, w - 1]) {
      const idx = (y * w + x) * 4;
      borderR += data[idx];
      borderG += data[idx + 1];
      borderB += data[idx + 2];
      borderCount++;
    }
  }

  const bgR = borderCount ? borderR / borderCount : 40;
  const bgG = borderCount ? borderG / borderCount : 40;
  const bgB = borderCount ? borderB / borderCount : 40;

  let sumX = 0;
  let sumY = 0;
  let skinWeight = 0;

  // Bias scan toward upper-center 70% where face normally sits
  const xMin = Math.floor(w * 0.15);
  const xMax = Math.ceil(w * 0.85);
  const yMin = Math.floor(h * 0.08);
  const yMax = Math.ceil(h * 0.72);

  for (let y = yMin; y < yMax; y++) {
    for (let x = xMin; x < xMax; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      // Broad illumination-tolerant YCbCr skin check
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      if (cb >= 77 && cb <= 130 && cr >= 132 && cr <= 176) {
        sumX += x;
        sumY += y;
        skinWeight += 1;
      }
    }
  }

  if (skinWeight >= Math.max(8, w * h * 0.015)) {
    return {
      cx: sumX / skinWeight / w,
      cy: Math.min(0.62, Math.max(0.28, sumY / skinWeight / h + 0.04)),
      bgR,
      bgG,
      bgB
    };
  }

  return { cx: 0.5, cy: 0.42, bgR, bgG, bgB };
}

function buildPortraitMaskImageData(
  srcData: Uint8ClampedArray,
  maskImage: ImageData,
  w: number,
  h: number,
  smoothedCx: number,
  smoothedCy: number,
  bgR: number,
  bgG: number,
  bgB: number
) {
  const out = maskImage.data;
  for (let y = 0; y < h; y++) {
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const idx = (y * w + x) * 4;

      // Head ellipse + shoulder cone prior
      const headDx = (nx - smoothedCx) / 0.21;
      const headDy = (ny - smoothedCy) / 0.27;
      const headDist = Math.hypot(headDx, headDy);

      const torsoTop = smoothedCy + 0.06;
      const torsoProgress = Math.max(0, Math.min(1, (ny - torsoTop) / Math.max(0.2, 1 - torsoTop)));
      const shoulderRadius = 0.22 + torsoProgress * 0.22;
      const torsoDist = ny >= torsoTop ? Math.abs(nx - smoothedCx) / shoulderRadius : 99;

      const shapeDist = Math.min(headDist, torsoDist);

      const dr = srcData[idx] - bgR;
      const dg = srcData[idx + 1] - bgG;
      const db = srcData[idx + 2] - bgB;
      const colorDiff = Math.sqrt(dr * dr + dg * dg + db * db) / 255;

      // Core portrait area stays crisp; fringe transitions softly via color separation
      let alpha = 0;
      if (shapeDist < 0.72) {
        alpha = 255;
      } else if (shapeDist < 1.32) {
        const shapeFalloff = 1 - (shapeDist - 0.72) / 0.6;
        const colorBoost = colorDiff > 0.2 ? 0.36 : -0.18;
        const combined = Math.max(0, Math.min(1, shapeFalloff * 0.92 + colorBoost));
        alpha = Math.round(combined * 255);
      }

      out[idx] = 255;
      out[idx + 1] = 255;
      out[idx + 2] = 255;
      out[idx + 3] = alpha;
    }
  }
}

export interface VideoEffectsProcessor {
  stream: MediaStream;
  track: MediaStreamTrack;
  updateConfig: (next: VideoEffectsConfig) => void;
  dispose: () => void;
}

export function createVideoEffectsProcessor(
  sourceTrack: MediaStreamTrack,
  initialConfig: VideoEffectsConfig
): VideoEffectsProcessor | null {
  if (typeof document === "undefined" || !isCanvasCaptureSupported(document)) {
    return null;
  }

  let currentConfig: VideoEffectsConfig = { ...initialConfig };
  let disposed = false;

  const settings = sourceTrack.getSettings ? sourceTrack.getSettings() : {};
  const initWidth = Math.max(320, Math.min(1280, settings.width || 640));
  const initHeight = Math.max(240, Math.min(720, settings.height || 480));

  const outputCanvas = document.createElement("canvas");
  outputCanvas.width = initWidth;
  outputCanvas.height = initHeight;
  const outCtx = outputCanvas.getContext("2d");
  if (!outCtx) return null;

  const fgCanvas = document.createElement("canvas");
  fgCanvas.width = initWidth;
  fgCanvas.height = initHeight;
  const fgCtx = fgCanvas.getContext("2d");

  const maskW = 96;
  const maskH = 54;
  const sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = maskW;
  sampleCanvas.height = maskH;
  const sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });

  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = maskW;
  maskCanvas.height = maskH;
  const maskCtx = maskCanvas.getContext("2d");
  const maskImage = maskCtx ? maskCtx.createImageData(maskW, maskH) : null;

  const backdropCacheCanvas = document.createElement("canvas");
  backdropCacheCanvas.width = initWidth;
  backdropCacheCanvas.height = initHeight;
  const backdropCacheCtx = backdropCacheCanvas.getContext("2d");
  let cachedBackdropKey = "";

  let customImageEl: HTMLImageElement | null = null;
  let customImageLoadedUrl = "";

  const loadCustomImage = (url?: string | null) => {
    if (!url) {
      customImageEl = null;
      customImageLoadedUrl = "";
      cachedBackdropKey = "";
      return;
    }
    if (url === customImageLoadedUrl) return;
    customImageLoadedUrl = url;
    cachedBackdropKey = "";
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!disposed && customImageLoadedUrl === url) {
        customImageEl = img;
        cachedBackdropKey = "";
      }
    };
    img.src = url;
  };
  loadCustomImage(currentConfig.customImageUrl);

  const sourceVideo = document.createElement("video");
  sourceVideo.muted = true;
  sourceVideo.playsInline = true;
  sourceVideo.autoplay = true;
  sourceVideo.srcObject = new MediaStream([sourceTrack]);
  sourceVideo.play().catch(() => {});

  const captureStreamFn =
    outputCanvas.captureStream?.bind(outputCanvas) ||
    (outputCanvas as HTMLCanvasElement & { mozCaptureStream?: (fps?: number) => MediaStream })
      .mozCaptureStream?.bind(outputCanvas);
  const processedStream = captureStreamFn ? captureStreamFn(30) : null;
  const processedTrack = processedStream?.getVideoTracks()[0] || null;
  if (!processedStream || !processedTrack) {
    sourceVideo.srcObject = null;
    return null;
  }

  let smoothedCx = 0.5;
  let smoothedCy = 0.42;
  let frameTick = 0;

  const renderFrame = () => {
    if (disposed) return;

    const vw = sourceVideo.videoWidth;
    const vh = sourceVideo.videoHeight;
    if (vw > 0 && vh > 0 && sourceVideo.readyState >= 2) {
      // Keep canvas aligned to actual camera aspect without exceeding 960px wide for smooth 30fps
      const scale = vw > 960 ? 960 / vw : 1;
      const targetW = Math.max(2, Math.round(vw * scale));
      const targetH = Math.max(2, Math.round(vh * scale));
      if (outputCanvas.width !== targetW || outputCanvas.height !== targetH) {
        outputCanvas.width = targetW;
        outputCanvas.height = targetH;
        fgCanvas.width = targetW;
        fgCanvas.height = targetH;
        backdropCacheCanvas.width = targetW;
        backdropCacheCanvas.height = targetH;
        cachedBackdropKey = "";
      }

      const bgOption = resolveVirtualBackgroundOption(currentConfig.backgroundId);
      const filterOption = resolveVideoColorFilterOption(currentConfig.filterId);
      const needsSegmentation =
        bgOption.kind === "blur" ||
        bgOption.kind === "scene" ||
        (bgOption.kind === "custom" && Boolean(customImageEl));

      if (!needsSegmentation || !fgCtx || !sampleCtx || !maskCtx || !maskImage) {
        outCtx.save();
        outCtx.filter = filterOption.cssFilter;
        outCtx.drawImage(sourceVideo, 0, 0, targetW, targetH);
        outCtx.filter = "none";
        if (filterOption.tintOverlay) {
          outCtx.fillStyle = filterOption.tintOverlay;
          outCtx.fillRect(0, 0, targetW, targetH);
        }
        outCtx.restore();
      } else {
        // 1. Update portrait mask every 2nd frame
        if (frameTick % 2 === 0) {
          sampleCtx.drawImage(sourceVideo, 0, 0, maskW, maskH);
          const srcPixels = sampleCtx.getImageData(0, 0, maskW, maskH).data;
          const anchor = estimatePortraitAnchor(srcPixels, maskW, maskH);
          smoothedCx = smoothedCx * 0.72 + anchor.cx * 0.28;
          smoothedCy = smoothedCy * 0.72 + anchor.cy * 0.28;
          buildPortraitMaskImageData(
            srcPixels,
            maskImage,
            maskW,
            maskH,
            smoothedCx,
            smoothedCy,
            anchor.bgR,
            anchor.bgG,
            anchor.bgB
          );
          maskCtx.putImageData(maskImage, 0, 0);
        }

        // 2. Render background layer
        if (bgOption.kind === "blur") {
          outCtx.save();
          // Slight overscan avoids dark edge halo when applying strong blur
          const pad = Math.round(bgOption.blurPx * 0.75);
          const baseFilter =
            filterOption.cssFilter === "none" ? "" : `${filterOption.cssFilter} `;
          outCtx.filter = `${baseFilter}blur(${bgOption.blurPx}px)`;
          outCtx.drawImage(
            sourceVideo,
            -pad,
            -pad,
            targetW + pad * 2,
            targetH + pad * 2
          );
          outCtx.restore();
        } else if (backdropCacheCtx) {
          const cacheKey = `${bgOption.id}:${targetW}x${targetH}:${
            bgOption.kind === "custom" ? customImageLoadedUrl : ""
          }`;
          if (cachedBackdropKey !== cacheKey) {
            if (bgOption.kind === "custom" && customImageEl && customImageEl.naturalWidth > 0) {
              const crop = computeCoverCropRect(
                customImageEl.naturalWidth,
                customImageEl.naturalHeight,
                targetW,
                targetH
              );
              backdropCacheCtx.drawImage(
                customImageEl,
                crop.sx,
                crop.sy,
                crop.sw,
                crop.sh,
                0,
                0,
                targetW,
                targetH
              );
            } else {
              drawPresetBackdrop(backdropCacheCtx, targetW, targetH, bgOption);
            }
            cachedBackdropKey = cacheKey;
          }
          outCtx.drawImage(backdropCacheCanvas, 0, 0, targetW, targetH);
        }

        // 3. Render masked foreground person with color filter
        fgCtx.save();
        fgCtx.globalCompositeOperation = "source-over";
        fgCtx.clearRect(0, 0, targetW, targetH);
        fgCtx.filter = "blur(10px)";
        fgCtx.drawImage(maskCanvas, 0, 0, targetW, targetH);
        fgCtx.filter = "none";
        fgCtx.globalCompositeOperation = "source-in";
        fgCtx.filter = filterOption.cssFilter;
        fgCtx.drawImage(sourceVideo, 0, 0, targetW, targetH);
        fgCtx.filter = "none";
        if (filterOption.tintOverlay) {
          fgCtx.fillStyle = filterOption.tintOverlay;
          fgCtx.fillRect(0, 0, targetW, targetH);
        }
        fgCtx.restore();

        outCtx.drawImage(fgCanvas, 0, 0, targetW, targetH);
      }

      frameTick += 1;
    }
  };

  // Use interval instead of requestAnimationFrame so video stream keeps pushing even if tab is dimmed
  const timerId = window.setInterval(renderFrame, 33);
  renderFrame();

  return {
    stream: processedStream,
    track: processedTrack,
    updateConfig(next) {
      currentConfig = { ...next };
      loadCustomImage(next.customImageUrl);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      window.clearInterval(timerId);
      try {
        processedTrack.stop();
      } catch {
        // Ignore
      }
      sourceVideo.pause();
      sourceVideo.srcObject = null;
      customImageEl = null;
    }
  };
}
