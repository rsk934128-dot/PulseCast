export interface TrackLike {
  kind?: string;
  readyState?: string;
  muted?: boolean;
  enabled?: boolean;
}

export interface TransceiverLike {
  direction?: string;
  currentDirection?: string | null;
  receiver?: {
    track?: TrackLike | null;
  } | null;
}

export function isDisplayMediaSupported(
  nav: { mediaDevices?: { getDisplayMedia?: unknown } } | undefined =
    typeof navigator !== "undefined" ? navigator : undefined
): boolean {
  return typeof nav?.mediaDevices?.getDisplayMedia === "function";
}

export function buildDisplayMediaConstraints(
  includeScreenAudio: boolean
): DisplayMediaStreamOptions {
  return {
    video: {
      frameRate: { ideal: 30, max: 30 }
    },
    audio: includeScreenAudio
  };
}

export function shouldShowRemoteVideo(
  videoTracks: readonly TrackLike[],
  transceivers: readonly TransceiverLike[] = []
): boolean {
  const hasUnmutedTransceiverTrack = transceivers.some((transceiver) => {
    const track = transceiver.receiver?.track;
    if (!track || track.kind !== "video") return false;
    if (track.readyState !== "live" || track.muted === true) return false;
    const dir = transceiver.currentDirection || transceiver.direction;
    return dir !== "inactive" && dir !== "sendonly";
  });

  if (hasUnmutedTransceiverTrack) {
    return true;
  }

  return videoTracks.some(
    (track) => track.readyState === "live" && track.muted !== true
  );
}

export function resolvePostScreenShareVideoTrack<T extends TrackLike>(params: {
  callType: string;
  cameraOff: boolean;
  cameraTracks: readonly T[];
}): T | null {
  if (params.callType === "audio" || params.cameraOff) {
    return null;
  }
  return params.cameraTracks.find((track) => track.readyState === "live") ?? null;
}

export function formatScreenShareStatusBadge(
  isSharing: boolean,
  hasScreenAudio: boolean
): string {
  if (!isSharing) return "";
  return hasScreenAudio ? "Sharing Screen + Audio" : "Sharing Screen";
}
