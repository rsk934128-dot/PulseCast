export interface MicAudioProcessingSettings {
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
}

export const DEFAULT_MIC_PROCESSING_SETTINGS: MicAudioProcessingSettings = {
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true
};

export function buildMicAudioConstraints(
  settings: MicAudioProcessingSettings
): MediaTrackConstraints {
  return {
    echoCancellation: settings.echoCancellation,
    noiseSuppression: settings.noiseSuppression,
    autoGainControl: settings.autoGainControl
  };
}

export function getSupportedAudioProcessingCapabilities(
  mediaDevices: { getSupportedConstraints?: () => MediaTrackSupportedConstraints } | undefined =
    typeof navigator !== "undefined" ? navigator.mediaDevices : undefined
): { noiseSuppression: boolean; echoCancellation: boolean } {
  if (!mediaDevices || typeof mediaDevices.getSupportedConstraints !== "function") {
    return { noiseSuppression: true, echoCancellation: true };
  }
  const supported = mediaDevices.getSupportedConstraints();
  return {
    noiseSuppression: supported.noiseSuppression !== false,
    echoCancellation: supported.echoCancellation !== false
  };
}

export function needsAudioTrackConstraintReacquire(
  requested: Pick<MicAudioProcessingSettings, "noiseSuppression" | "echoCancellation">,
  applied?: { noiseSuppression?: boolean; echoCancellation?: boolean } | null
): boolean {
  if (!applied) return false;
  if (
    typeof applied.noiseSuppression === "boolean" &&
    applied.noiseSuppression !== requested.noiseSuppression
  ) {
    return true;
  }
  if (
    typeof applied.echoCancellation === "boolean" &&
    applied.echoCancellation !== requested.echoCancellation
  ) {
    return true;
  }
  return false;
}

export function formatMicProcessingStatusBadge(
  settings: Pick<MicAudioProcessingSettings, "noiseSuppression" | "echoCancellation">
): string {
  if (settings.noiseSuppression && settings.echoCancellation) {
    return "Noise Suppression + Echo Cancel";
  }
  if (settings.noiseSuppression) {
    return "Noise Suppression On";
  }
  if (settings.echoCancellation) {
    return "Echo Cancellation On";
  }
  return "Raw Mic (DSP Off)";
}
