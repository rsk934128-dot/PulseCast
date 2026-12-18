import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowLeftRight,
  AudioLines,
  Check,
  Clock,
  Copy,
  Disc,
  Download,
  ImagePlus,
  Maximize2,
  Minimize2,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  Phone,
  PhoneOff,
  Radio,
  RefreshCw,
  RotateCcw,
  Scan,
  Sparkles,
  Square,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Waves,
  X
} from "lucide-react";
import {
  endCallSession,
  joinCallSession,
  observeCallSignals,
  resolveIsUserOnline,
  sendCallSignal
} from "../repository";
import { formatDuration } from "../mediaUtils";
import { callAudio, logAudioIssue, type AudioUiState } from "../callAudio";
import { useUser } from "../hooks/useUser";
import { buildIceConfiguration } from "../webrtcConfig";
import {
  extractDiagnosticsFromStats,
  formatIceRouteLabel,
  formatNetworkBadgeLabel,
  formatQualityLabel,
  type CallNetworkDiagnostics,
  type DiagnosticsBitrateSample,
  type RtcStatLike
} from "../callDiagnostics";
import {
  buildDisplayMediaConstraints,
  formatScreenShareStatusBadge,
  isDisplayMediaSupported,
  resolvePostScreenShareVideoTrack,
  shouldShowRemoteVideo
} from "../screenShare";
import {
  VIDEO_COLOR_FILTER_OPTIONS,
  VIRTUAL_BACKGROUND_OPTIONS,
  createVideoEffectsProcessor,
  formatVideoEffectsBadge,
  isCanvasCaptureSupported,
  isVideoEffectsActive,
  validateCustomBackgroundFile,
  type VideoColorFilterId,
  type VideoEffectsConfig,
  type VideoEffectsProcessor,
  type VirtualBackgroundId
} from "../videoEffects";
import {
  DEFAULT_MIC_PROCESSING_SETTINGS,
  buildMicAudioConstraints,
  formatMicProcessingStatusBadge,
  getSupportedAudioProcessingCapabilities,
  needsAudioTrackConstraintReacquire,
  type MicAudioProcessingSettings
} from "../audioProcessing";
import {
  createIdleStunTurnProbeResult,
  runLiveStunTurnProbe,
  type StunTurnProbeResult
} from "../stunTurnProbe";
import { DualNetworkMetricGauges, StunTurnProbePanel } from "./NetworkDiagnosticGauge";
import type { CallSession, CallSignal, CreatorProfile, PublicAppConfig } from "../types";
import { UserAvatar } from "./UserAvatar";

type RtcConnectionStatus = "waiting" | "connecting" | "connected" | "reconnecting";

interface CallRecordingResult {
  url: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  roomCode: string;
}

interface ActiveRecordingSession {
  recorder: MediaRecorder;
  chunks: Blob[];
  audioCtx: AudioContext | null;
  audioDest: MediaStreamAudioDestinationNode | null;
  connectedTrackIds: Set<string>;
  mixedStream: MediaStream;
  canvasTimer: number | null;
  timerInterval: number | null;
  startedAtMs: number;
  roomCode: string;
  mimeType: string;
}

function pickRecordingMimeType(includeVideo: boolean): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidates = includeVideo
    ? [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
        "video/mp4"
      ]
    : [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
        "audio/mp4"
      ];
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime)) || "";
}

function formatRecordingSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return formatDuration(safe);
}

function drawVideoCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  const videoRatio = vw / vh;
  const targetRatio = dw / dh;
  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;
  if (videoRatio > targetRatio) {
    sw = vh * targetRatio;
    sx = (vw - sw) / 2;
  } else {
    sh = vw / targetRatio;
    sy = (vh - sh) / 2;
  }
  ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
}

interface CallsViewProps {
  uid: string;
  userName: string;
  sessions: CallSession[];
  creators: CreatorProfile[];
  activeCall: CallSession | null;
  publicAppConfig?: PublicAppConfig | null;
  onActiveCallChange: (call: CallSession | null) => void;
  onStartCall: (callType: "audio" | "video" | "group", targetCreator?: CreatorProfile | null) => Promise<void>;
  onAnswerCall: (session: CallSession) => Promise<void>;
  onDeclineCall: (session: CallSession) => Promise<void>;
  onOpenCreatorProfile: (creator: CreatorProfile) => void;
  onNotify: (msg: string) => void;
}

export function CallsView({
  uid,
  userName,
  sessions,
  creators,
  activeCall,
  publicAppConfig,
  onActiveCallChange,
  onStartCall,
  onAnswerCall,
  onDeclineCall,
  onOpenCreatorProfile,
  onNotify
}: CallsViewProps) {
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const [pendingCallTypePrompt, setPendingCallTypePrompt] = useState<"audio" | "video" | null>(null);
  const [busy, setBusy] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaReadyTick, setMediaReadyTick] = useState(0);
  const [mediaSettledCallId, setMediaSettledCallId] = useState<string | null>(null);
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [audioContextBlocked, setAudioContextBlocked] = useState(false);
  const [audioSuspendedAfterAttempt, setAudioSuspendedAfterAttempt] = useState(false);
  const [audioUiState, setAudioUiState] = useState<AudioUiState>(() => callAudio.getUiState());
  const [activatingAudio, setActivatingAudio] = useState(false);
  const [signals, setSignals] = useState<CallSignal[]>([]);
  const [rtcStatus, setRtcStatus] = useState<RtcConnectionStatus>("waiting");
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [shareScreenWithAudio, setShareScreenWithAudio] = useState(true);
  const [screenAudioActive, setScreenAudioActive] = useState(false);
  const [isLocalStageSpotlight, setIsLocalStageSpotlight] = useState(false);
  const [backgroundId, setBackgroundId] = useState<VirtualBackgroundId>("none");
  const [colorFilterId, setColorFilterId] = useState<VideoColorFilterId>("natural");
  const [customBackgroundUrl, setCustomBackgroundUrl] = useState<string | null>(null);
  const [customBackgroundName, setCustomBackgroundName] = useState<string | null>(null);
  const [showVideoEffectsPanel, setShowVideoEffectsPanel] = useState(false);
  const [noiseSuppressionEnabled, setNoiseSuppressionEnabled] = useState(
    DEFAULT_MIC_PROCESSING_SETTINGS.noiseSuppression
  );
  const [echoCancellationEnabled, setEchoCancellationEnabled] = useState(
    DEFAULT_MIC_PROCESSING_SETTINGS.echoCancellation
  );
  const [applyingMicProcessing, setApplyingMicProcessing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [completedRecording, setCompletedRecording] = useState<CallRecordingResult | null>(null);
  const [videoFitMode, setVideoFitMode] = useState<"contain" | "cover">("contain");
  const [isCallFullscreen, setIsCallFullscreen] = useState(false);
  const [crossNetworkStalled, setCrossNetworkStalled] = useState(false);
  const [showDiagnosticsPanel, setShowDiagnosticsPanel] = useState(false);
  const [networkDiagnostics, setNetworkDiagnostics] = useState<CallNetworkDiagnostics>(() => ({
    qualityTier: "connecting",
    routeType: "unknown",
    rttMs: null,
    packetLossPct: null,
    kbps: null,
    iceConnectionState: "new",
    hasTurnConfigured: false,
    localCandidateType: null,
    remoteCandidateType: null
  }));
  const diagnosticsSampleRef = useRef<DiagnosticsBitrateSample | null>(null);
  const [stunTurnProbe, setStunTurnProbe] = useState<StunTurnProbeResult>(() =>
    createIdleStunTurnProbeResult(false)
  );
  const probeAbortRef = useRef<AbortController | null>(null);

  const iceConfig = useMemo(() => buildIceConfiguration(publicAppConfig), [publicAppConfig]);
  const screenShareSupported = useMemo(() => isDisplayMediaSupported(), []);
  const videoEffectsSupported = useMemo(() => isCanvasCaptureSupported(), []);
  const audioProcessingCapabilities = useMemo(
    () => getSupportedAudioProcessingCapabilities(),
    []
  );

  const videoStageRef = useRef<HTMLDivElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const videoEffectsProcessorRef = useRef<VideoEffectsProcessor | null>(null);
  const customBgInputRef = useRef<HTMLInputElement | null>(null);
  const customBgObjectUrlRef = useRef<string | null>(null);
  const micProcessingRef = useRef<MicAudioProcessingSettings>({
    ...DEFAULT_MIC_PROCESSING_SETTINGS
  });
  micProcessingRef.current = {
    noiseSuppression: noiseSuppressionEnabled,
    echoCancellation: echoCancellationEnabled,
    autoGainControl: DEFAULT_MIC_PROCESSING_SETTINGS.autoGainControl
  };
  const videoEffectsConfigRef = useRef<VideoEffectsConfig>({
    backgroundId: "none",
    filterId: "natural",
    customImageUrl: null
  });
  videoEffectsConfigRef.current = {
    backgroundId,
    filterId: colorFilterId,
    customImageUrl: customBackgroundUrl
  };
  const screenAudioMixRef = useRef<{
    ctx: AudioContext;
    micGain: GainNode;
    screenGain: GainNode;
    dest: MediaStreamAudioDestinationNode;
    mixedTrack: MediaStreamTrack;
  } | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteVideoOnlyStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const offeredPeersRef = useRef<Set<string>>(new Set());
  const offerInFlightPeersRef = useRef<Set<string>>(new Set());
  const pendingOfferPeersRef = useRef<Set<string>>(new Set());
  const processedSignalIdsRef = useRef<Set<string>>(new Set());
  const iceRestartCountsRef = useRef<Map<string, number>>(new Map());
  const lastIceRestartAtRef = useRef<Map<string, number>>(new Map());
  const disconnectedTimersRef = useRef<Map<string, number>>(new Map());
  const signalChainRef = useRef<Promise<void>>(Promise.resolve());
  const recordingSessionRef = useRef<ActiveRecordingSession | null>(null);
  const completedRecordingUrlRef = useRef<string | null>(null);
  const activeCallRef = useRef<CallSession | null>(activeCall);
  const activePeerNameRef = useRef<string>("PulseCast Peer");
  const callActiveStartedAtRef = useRef<{ callId: string; startedAtMs: number } | null>(null);
  const isScreenSharingRef = useRef(false);
  isScreenSharingRef.current = isScreenSharing;

  useEffect(() => {
    const onFullscreenChange = () => {
      const stageEl = videoStageRef.current;
      setIsCallFullscreen(Boolean(stageEl && document.fullscreenElement === stageEl));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const handleToggleCallFullscreen = () => {
    const stageEl = videoStageRef.current;
    if (!stageEl) return;
    if (document.fullscreenElement === stageEl) {
      void document.exitFullscreen().catch(() => {});
    } else if (typeof stageEl.requestFullscreen === "function") {
      void stageEl.requestFullscreen().catch(() => {});
    }
  };

  const creatorsById = useMemo(() => {
    const map = new Map<string, CreatorProfile>();
    creators.forEach((c) => {
      if (c.userId) map.set(c.userId, c);
    });
    return map;
  }, [creators]);

  const otherCreators = useMemo(
    () => creators.filter((c) => c.userId !== uid),
    [creators, uid]
  );

  const selectedTargetCreator = useMemo(
    () => otherCreators.find((c) => c.userId === selectedTargetId) || null,
    [otherCreators, selectedTargetId]
  );

  const connectAudioTracksToRecorder = (
    session: ActiveRecordingSession,
    stream: MediaStream | null
  ) => {
    if (!session.audioCtx || !session.audioDest || !stream) return;
    const newTracks = stream
      .getAudioTracks()
      .filter((t) => t.readyState === "live" && !session.connectedTrackIds.has(t.id));
    if (newTracks.length === 0) return;
    try {
      const trackStream = new MediaStream(newTracks);
      const source = session.audioCtx.createMediaStreamSource(trackStream);
      source.connect(session.audioDest);
      newTracks.forEach((t) => session.connectedTrackIds.add(t.id));
    } catch (err) {
      logAudioIssue("recordingMixer.connect", err);
    }
  };

  const stopActiveRecording = (fromCallEnd = false) => {
    const session = recordingSessionRef.current;
    if (!session) return;
    recordingSessionRef.current = null;
    setIsRecording(false);

    if (session.canvasTimer !== null) {
      window.clearInterval(session.canvasTimer);
      session.canvasTimer = null;
    }
    if (session.timerInterval !== null) {
      window.clearInterval(session.timerInterval);
      session.timerInterval = null;
    }

    if (session.recorder.state !== "inactive") {
      try {
        session.recorder.stop();
      } catch {
        // Ignore if already stopping
      }
      if (fromCallEnd) {
        onNotify("Finalizing call recording for download...");
      }
    } else {
      session.mixedStream.getTracks().forEach((t) => t.stop());
      session.audioCtx?.close().catch(() => {});
    }
  };

  const handleDismissRecording = () => {
    if (completedRecordingUrlRef.current) {
      URL.revokeObjectURL(completedRecordingUrlRef.current);
      completedRecordingUrlRef.current = null;
    }
    setCompletedRecording(null);
  };

  const teardownScreenAudioMix = () => {
    const activeMix = screenAudioMixRef.current;
    if (activeMix) {
      screenAudioMixRef.current = null;
      try {
        activeMix.mixedTrack.stop();
      } catch {
        // Ignore
      }
      activeMix.ctx.close().catch(() => {});
    }
    setScreenAudioActive(false);
  };

  const getEffectiveOutboundAudio = (): {
    track: MediaStreamTrack | null;
    stream: MediaStream | null;
  } => {
    const mix = screenAudioMixRef.current;
    if (mix && mix.mixedTrack.readyState === "live") {
      return { track: mix.mixedTrack, stream: mix.dest.stream };
    }
    const micTrack =
      localStreamRef.current?.getAudioTracks().find((t) => t.readyState === "live") || null;
    return { track: micTrack, stream: micTrack ? localStreamRef.current : null };
  };

  const teardownVideoEffects = () => {
    if (videoEffectsProcessorRef.current) {
      videoEffectsProcessorRef.current.dispose();
      videoEffectsProcessorRef.current = null;
    }
  };

  const getEffectiveLocalCameraTrack = (cameraOffOverride = cameraOff): MediaStreamTrack | null => {
    if (cameraOffOverride || activeCallRef.current?.callType === "audio") {
      return null;
    }
    const processedTrack = videoEffectsProcessorRef.current?.track;
    if (processedTrack && processedTrack.readyState === "live") {
      return processedTrack;
    }
    return localStreamRef.current?.getVideoTracks().find((t) => t.readyState === "live") || null;
  };

  const cleanupWebRtc = () => {
    stopActiveRecording(true);
    teardownScreenAudioMix();
    teardownVideoEffects();

    disconnectedTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    disconnectedTimersRef.current.clear();
    peerConnectionsRef.current.forEach((pc) => {
      try {
        pc.onicecandidate = null;
        pc.oniceconnectionstatechange = null;
        pc.onconnectionstatechange = null;
        pc.onsignalingstatechange = null;
        pc.ontrack = null;
        pc.close();
      } catch {
        // Ignore
      }
    });
    peerConnectionsRef.current.clear();
    pendingCandidatesRef.current.clear();
    offeredPeersRef.current.clear();
    offerInFlightPeersRef.current.clear();
    pendingOfferPeersRef.current.clear();
    processedSignalIdsRef.current.clear();
    iceRestartCountsRef.current.clear();
    lastIceRestartAtRef.current.clear();
    signalChainRef.current = Promise.resolve();

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }
    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach((t) => t.stop());
      remoteStreamRef.current = null;
    }
    remoteVideoOnlyStreamRef.current = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    setIsScreenSharing(false);
    setScreenAudioActive(false);
    setIsLocalStageSpotlight(false);
    setShowVideoEffectsPanel(false);
    setHasRemoteVideo(false);
    setAudioPlaybackBlocked(false);
    setMediaSettledCallId(null);
    setCrossNetworkStalled(false);
    setShowDiagnosticsPanel(false);
    diagnosticsSampleRef.current = null;
    setNetworkDiagnostics({
      qualityTier: "connecting",
      routeType: "unknown",
      rttMs: null,
      packetLossPct: null,
      kbps: null,
      iceConnectionState: "new",
      hasTurnConfigured: iceConfig.hasTurnRelay,
      localCandidateType: null,
      remoteCandidateType: null
    });
    setRtcStatus("waiting");
  };

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    completedRecordingUrlRef.current = completedRecording?.url || null;
  }, [completedRecording?.url]);

  useEffect(() => {
    return () => {
      stopActiveRecording(false);
      teardownVideoEffects();
      if (completedRecordingUrlRef.current) {
        URL.revokeObjectURL(completedRecordingUrlRef.current);
        completedRecordingUrlRef.current = null;
      }
      if (customBgObjectUrlRef.current) {
        URL.revokeObjectURL(customBgObjectUrlRef.current);
        customBgObjectUrlRef.current = null;
      }
      probeAbortRef.current?.abort();
    };
  }, []);

  const handleRunStunTurnProbe = () => {
    probeAbortRef.current?.abort();
    const controller = new AbortController();
    probeAbortRef.current = controller;
    void runLiveStunTurnProbe({
      iceServers: iceConfig.iceServers,
      hasTurnConfigured: iceConfig.hasTurnRelay,
      onUpdate: (next) => setStunTurnProbe(next),
      signal: controller.signal
    });
  };

  // Subscribe to Web Audio autoplay state & install global gesture unlock
  useEffect(() => {
    const uninstall = callAudio.installGestureUnlock();
    const unsubBlocked = callAudio.subscribeBlocked(setAudioContextBlocked);
    const unsubSuspended = callAudio.subscribeSuspendedAfterAttempt(
      setAudioSuspendedAfterAttempt
    );
    const unsubUiState = callAudio.subscribeUiState(setAudioUiState);
    return () => {
      uninstall();
      unsubBlocked();
      unsubSuspended();
      unsubUiState();
    };
  }, []);

  // Register remote media elements for gesture-based output activation
  useEffect(() => {
    if (!activeCall) return;
    const unregAudio = callAudio.registerMediaElement(remoteAudioRef.current);
    const unregVideo = callAudio.registerMediaElement(remoteVideoRef.current);
    return () => {
      unregAudio();
      unregVideo();
    };
  }, [activeCall?.id, hasRemoteVideo]);

  // Real-time wall-clock call duration timer, starting when call status transitions to 'active'
  useEffect(() => {
    if (!activeCall || activeCall.status !== "active") {
      callActiveStartedAtRef.current = null;
      setElapsedSec(0);
      return;
    }

    if (callActiveStartedAtRef.current?.callId !== activeCall.id) {
      const seedSec = Math.max(0, activeCall.durationSec || 0);
      callActiveStartedAtRef.current = {
        callId: activeCall.id,
        startedAtMs: Date.now() - seedSec * 1000
      };
    }

    const syncElapsed = () => {
      const started = callActiveStartedAtRef.current;
      if (!started) return;
      setElapsedSec(Math.max(0, Math.floor((Date.now() - started.startedAtMs) / 1000)));
    };

    syncElapsed();
    const interval = window.setInterval(syncElapsed, 250);
    return () => window.clearInterval(interval);
  }, [activeCall?.id, activeCall?.status]);

  const acquireLocalMedia = async (call: CallSession): Promise<MediaStream | null> => {
    const wantVideo = call.callType !== "audio";
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaError("Browser microphone/camera API is unavailable on this page (HTTPS required).");
      return null;
    }

    const audioConstraints = buildMicAudioConstraints(micProcessingRef.current);

    if (wantVideo) {
      const videoAttempts: Array<{ constraints: MediaStreamConstraints; label: string }> = [
        {
          label: "primary_facing_user",
          constraints: { audio: audioConstraints, video: { facingMode: "user" } }
        },
        {
          label: "unconstrained_av",
          constraints: { audio: true, video: true }
        }
      ];
      for (const attempt of videoAttempts) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia(attempt.constraints);
          setCameraOff(stream.getVideoTracks().length === 0);
          setMediaError(null);
          return stream;
        } catch (err) {
          logAudioIssue(`getUserMedia(${attempt.label})`, err, attempt.constraints.audio);
        }
      }

      const audioOnlyAttempts: MediaStreamConstraints[] = [
        { audio: audioConstraints, video: false },
        { audio: true, video: false }
      ];
      for (const constraints of audioOnlyAttempts) {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia(constraints);
          setCameraOff(true);
          setMediaError("Camera was unavailable; continuing with microphone audio.");
          return audioOnly;
        } catch (audioErr) {
          logAudioIssue("getUserMedia(audioFallback)", audioErr, constraints.audio);
        }
      }

      try {
        const videoOnly = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        setCameraOff(false);
        setMediaError("Microphone was unavailable; camera video is active.");
        return videoOnly;
      } catch (videoOnlyErr) {
        logAudioIssue("getUserMedia(videoOnlyFallback)", videoOnlyErr);
      }

      setCameraOff(true);
      setMediaError("Camera and microphone access denied. Allow permissions and tap Retry.");
      return null;
    }

    const audioOnlyAttempts: MediaStreamConstraints[] = [
      { audio: audioConstraints, video: false },
      { audio: true, video: false }
    ];
    for (const constraints of audioOnlyAttempts) {
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia(constraints);
        setCameraOff(true);
        setMediaError(null);
        return audioOnly;
      } catch (audioErr) {
        logAudioIssue("getUserMedia(audioCall)", audioErr, constraints.audio);
      }
    }

    setMediaError("Microphone permission was not granted. Allow mic access and tap Retry.");
    return null;
  };

  // Capture local audio/video when entering an activeCall
  useEffect(() => {
    if (!activeCall) {
      cleanupWebRtc();
      setMediaError(null);
      setSignals([]);
      return;
    }

    const wantVideo = activeCall.callType !== "audio";
    setMicMuted(false);
    setCameraOff(!wantVideo);
    setMediaError(null);
    setMediaSettledCallId(null);

    let cancelled = false;
    const startMedia = async () => {
      const stream = await acquireLocalMedia(activeCall);
      if (cancelled) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      if (stream) {
        stream.getAudioTracks().forEach((track) => {
          track.enabled = true;
        });
        stream.getVideoTracks().forEach((track) => {
          track.enabled = wantVideo;
        });
        localStreamRef.current = stream;
        if (
          wantVideo &&
          stream.getVideoTracks().some((t) => t.readyState === "live") &&
          isVideoEffectsActive(videoEffectsConfigRef.current)
        ) {
          const rawCam = stream.getVideoTracks().find((t) => t.readyState === "live");
          if (rawCam) {
            teardownVideoEffects();
            const proc = createVideoEffectsProcessor(rawCam, videoEffectsConfigRef.current);
            if (proc) {
              videoEffectsProcessorRef.current = proc;
            }
          }
        }
        if (recordingSessionRef.current) {
          connectAudioTracksToRecorder(recordingSessionRef.current, stream);
        }
      }
      setMediaSettledCallId(activeCall.id);
      setMediaReadyTick((t) => t + 1);
    };

    void startMedia();
    return () => {
      cancelled = true;
      cleanupWebRtc();
    };
  }, [activeCall?.id]);

  const unmuteAudioTracks = () => {
    setMicMuted(false);
    if (screenAudioMixRef.current) {
      screenAudioMixRef.current.micGain.gain.value = 1;
    }
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = true;
    });
    remoteStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = true;
    });
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = false;
      remoteAudioRef.current.volume = 1;
      if (remoteAudioRef.current.srcObject && remoteAudioRef.current.paused) {
        remoteAudioRef.current
          .play()
          .then(() => setAudioPlaybackBlocked(false))
          .catch(() => setAudioPlaybackBlocked(true));
      }
    }
  };

  // Explicitly unmute audio stream tracks when a call enters active state
  useEffect(() => {
    if (activeCall?.status === "active") {
      unmuteAudioTracks();
    }
  }, [activeCall?.id, activeCall?.status]);

  // Attach local & remote MediaStreams whenever video/audio elements mount or update
  useEffect(() => {
    const screenVideoTrack = screenStreamRef.current
      ?.getVideoTracks()
      .find((t) => t.readyState === "live");
    const camVideoTrack = getEffectiveLocalCameraTrack();
    const activeLocalVideoTrack = screenVideoTrack || camVideoTrack || null;

    if (localVideoRef.current && activeLocalVideoTrack) {
      const currentObj = localVideoRef.current.srcObject as MediaStream | null;
      const currentTrack = currentObj?.getVideoTracks()[0] || null;
      if (currentTrack?.id !== activeLocalVideoTrack.id) {
        localVideoRef.current.srcObject = new MediaStream([activeLocalVideoTrack]);
      }
      localVideoRef.current.play().catch(() => {});
    } else if (localVideoRef.current && !activeLocalVideoTrack) {
      localVideoRef.current.srcObject = null;
    }

    const remoteStream = remoteStreamRef.current;
    if (remoteStream) {
      remoteStream.getAudioTracks().forEach((track) => {
        track.enabled = true;
      });
      const liveRemoteVideos = remoteStream
        .getVideoTracks()
        .filter((t) => t.readyState === "live" && !t.muted);
      if (remoteVideoRef.current && liveRemoteVideos.length > 0) {
        let videoOnly = remoteVideoOnlyStreamRef.current;
        const currentIds = videoOnly
          ? videoOnly.getVideoTracks().map((t) => t.id).join(",")
          : "";
        const nextIds = liveRemoteVideos.map((t) => t.id).join(",");
        if (!videoOnly || currentIds !== nextIds) {
          videoOnly = new MediaStream(liveRemoteVideos);
          remoteVideoOnlyStreamRef.current = videoOnly;
        }
        remoteVideoRef.current.muted = true;
        if (remoteVideoRef.current.srcObject !== videoOnly) {
          remoteVideoRef.current.srcObject = videoOnly;
        }
        remoteVideoRef.current.play().catch(() => {});
      } else if (remoteVideoRef.current && liveRemoteVideos.length === 0) {
        remoteVideoRef.current.srcObject = null;
      }
      if (remoteAudioRef.current) {
        remoteAudioRef.current.muted = false;
        remoteAudioRef.current.volume = 1;
        if (remoteAudioRef.current.srcObject !== remoteStream) {
          remoteAudioRef.current.srcObject = remoteStream;
        }
        remoteAudioRef.current
          .play()
          .then(() => setAudioPlaybackBlocked(false))
          .catch(() => setAudioPlaybackBlocked(true));
      }
    }
  }, [
    activeCall?.id,
    hasRemoteVideo,
    isScreenSharing,
    cameraOff,
    backgroundId,
    colorFilterId,
    customBackgroundUrl,
    mediaReadyTick,
    rtcStatus
  ]);

  const handleTapToActivateAudio = async () => {
    setActivatingAudio(true);
    try {
      const activated = await callAudio.activateWithRetry({
        fromUserGesture: true,
        maxRetries: 3,
        recreateIfStuck: true
      });
      unmuteAudioTracks();
      if (remoteVideoRef.current && remoteVideoRef.current.srcObject) {
        remoteVideoRef.current.play().catch(() => {});
      }
      if (activated) {
        onNotify("Call audio activated.");
      } else {
        onNotify(
          "Audio is still suspended by the browser. Check site sound permissions and tap again."
        );
      }
    } finally {
      setActivatingAudio(false);
    }
  };

  const handleEnableRemoteAudioPlayback = () => {
    void callAudio.activateFromGesture();
    unmuteAudioTracks();
    if (remoteVideoRef.current && remoteVideoRef.current.srcObject) {
      remoteVideoRef.current.play().catch(() => {});
    }
  };

  // Auto-recover suspended audio output on the next user interaction during a call
  useEffect(() => {
    if (!activeCall || (!audioPlaybackBlocked && !audioContextBlocked)) return;
    const onUserInteraction = () => {
      handleEnableRemoteAudioPlayback();
    };
    const events: Array<keyof WindowEventMap> = ["pointerdown", "touchend", "click", "keydown"];
    events.forEach((evt) =>
      window.addEventListener(evt, onUserInteraction, { capture: true, passive: true })
    );
    return () => {
      events.forEach((evt) =>
        window.removeEventListener(evt, onUserInteraction, { capture: true })
      );
    };
  }, [activeCall?.id, audioPlaybackBlocked, audioContextBlocked]);

  const handleRetryMediaPermissions = async () => {
    void callAudio.activateFromGesture();
    if (!activeCall) return;
    const stream = await acquireLocalMedia(activeCall);
    if (!stream) return;

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
    }
    localStreamRef.current = stream;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = !micMuted;
    });
    stream.getVideoTracks().forEach((t) => {
      t.enabled = !cameraOff;
    });

    const screenAudioTrack = screenStreamRef.current
      ?.getAudioTracks()
      .find((t) => t.readyState === "live");
    if (screenAudioMixRef.current && screenAudioTrack) {
      const rebuiltMix = await createScreenAudioMix(screenAudioTrack);
      if (rebuiltMix) {
        await replaceOrAddOutboundAudioTrack(rebuiltMix.track, rebuiltMix.stream);
      }
    } else {
      const newMicTrack = stream.getAudioTracks().find((t) => t.readyState === "live") || null;
      await replaceOrAddOutboundAudioTrack(newMicTrack, stream);
    }

    if (!isScreenSharingRef.current) {
      teardownVideoEffects();
      const rawCamTrack = stream.getVideoTracks().find((t) => t.readyState === "live") || null;
      let outboundVideoTrack: MediaStreamTrack | null = rawCamTrack;
      let outboundVideoStream: MediaStream | null = rawCamTrack ? stream : null;
      if (
        rawCamTrack &&
        !cameraOff &&
        activeCall.callType !== "audio" &&
        isVideoEffectsActive(videoEffectsConfigRef.current)
      ) {
        const proc = createVideoEffectsProcessor(rawCamTrack, videoEffectsConfigRef.current);
        if (proc) {
          videoEffectsProcessorRef.current = proc;
          outboundVideoTrack = proc.track;
          outboundVideoStream = proc.stream;
        }
      }
      if (outboundVideoTrack && outboundVideoStream) {
        for (const [peerId, pc] of peerConnectionsRef.current.entries()) {
          const senders = pc.getSenders();
          const matchingSender = senders.find((s) => s.track?.kind === "video");
          if (matchingSender) {
            await matchingSender.replaceTrack(outboundVideoTrack).catch(() => {});
          } else {
            pc.addTrack(outboundVideoTrack, outboundVideoStream);
          }
          if (activeCall.status === "active") {
            await sendOfferWithQueue(peerId, pc, activeCall.roomCode);
          }
        }
      }
    }

    if (recordingSessionRef.current) {
      connectAudioTracksToRecorder(recordingSessionRef.current, stream);
    }

    setMediaSettledCallId(activeCall.id);
    setMediaReadyTick((t) => t + 1);
  };

  // Observe Firestore signals for activeCall
  useEffect(() => {
    if (!activeCall || activeCall.status === "ended") {
      setSignals([]);
      return;
    }
    return observeCallSignals(activeCall.roomCode, uid, setSignals);
  }, [activeCall?.roomCode, activeCall?.status, uid]);

  const syncRemoteVideoPresence = () => {
    const transceivers = Array.from(peerConnectionsRef.current.values()).flatMap((conn) =>
      conn.getTransceivers()
    );
    const remoteVideos = remoteStreamRef.current?.getVideoTracks() || [];
    setHasRemoteVideo(shouldShowRemoteVideo(remoteVideos, transceivers));
  };

  const sendOfferWithQueue = async (
    peerId: string,
    pc: RTCPeerConnection,
    callRoomCode: string,
    options?: { iceRestart?: boolean }
  ) => {
    if (pc.signalingState !== "stable" || offerInFlightPeersRef.current.has(peerId)) {
      pendingOfferPeersRef.current.add(peerId);
      return;
    }
    offerInFlightPeersRef.current.add(peerId);
    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
        ...(options?.iceRestart ? { iceRestart: true } : {})
      });
      if (pc.signalingState !== "stable") {
        pendingOfferPeersRef.current.add(peerId);
        return;
      }
      await pc.setLocalDescription(offer);
      await sendCallSignal({
        callId: callRoomCode,
        senderId: uid,
        recipientId: peerId,
        type: "offer",
        sdp: offer.sdp || ""
      });
    } catch {
      pendingOfferPeersRef.current.add(peerId);
    } finally {
      offerInFlightPeersRef.current.delete(peerId);
    }
  };

  const attemptIceRestart = (
    peerId: string,
    pc: RTCPeerConnection,
    callRoomCode: string,
    force = false
  ) => {
    if (pc.signalingState === "closed") return;
    const now = Date.now();
    const lastAt = lastIceRestartAtRef.current.get(peerId) || 0;
    const count = iceRestartCountsRef.current.get(peerId) || 0;
    if (!force && (count >= 3 || now - lastAt < 4000)) return;
    lastIceRestartAtRef.current.set(peerId, now);
    iceRestartCountsRef.current.set(peerId, count + 1);
    setRtcStatus("reconnecting");
    void sendOfferWithQueue(peerId, pc, callRoomCode, { iceRestart: true });
  };

  const handleReconnectCall = () => {
    const callRoomCode = activeCallRef.current?.roomCode;
    if (!callRoomCode) return;
    peerConnectionsRef.current.forEach((pc, peerId) => {
      iceRestartCountsRef.current.set(peerId, 0);
      lastIceRestartAtRef.current.set(peerId, 0);
      attemptIceRestart(peerId, pc, callRoomCode, true);
    });
    onNotify("Refreshing cross-network audio & video connection...");
  };

  const getOrCreatePeerConnection = (
    peerId: string,
    callRoomCode: string,
    callType: string
  ): RTCPeerConnection | null => {
    const existing = peerConnectionsRef.current.get(peerId);
    if (existing) return existing;
    if (typeof RTCPeerConnection === "undefined") return null;

    const pc = new RTCPeerConnection(iceConfig.rtcConfig);
    const stream = localStreamRef.current;
    const screenVideoTrack = screenStreamRef.current
      ?.getVideoTracks()
      .find((t) => t.readyState === "live");
    const outboundAudio = getEffectiveOutboundAudio();

    let addedAudio = false;
    let addedVideo = false;
    if (outboundAudio.track && outboundAudio.stream) {
      pc.addTrack(outboundAudio.track, outboundAudio.stream);
      addedAudio = true;
    }
    if (screenVideoTrack && screenStreamRef.current) {
      pc.addTrack(screenVideoTrack, screenStreamRef.current);
      addedVideo = true;
    } else {
      const effectiveCamTrack = getEffectiveLocalCameraTrack();
      const effectiveCamStream =
        effectiveCamTrack && videoEffectsProcessorRef.current?.track === effectiveCamTrack
          ? videoEffectsProcessorRef.current.stream
          : stream;
      if (effectiveCamTrack && effectiveCamStream) {
        pc.addTrack(effectiveCamTrack, effectiveCamStream);
        addedVideo = true;
      }
    }

    try {
      if (!addedAudio) {
        pc.addTransceiver("audio", { direction: "recvonly" });
      }
      if (!addedVideo && callType !== "audio") {
        pc.addTransceiver("video", { direction: "recvonly" });
      }
    } catch {
      // Ignore on older browsers
    }

    pc.onicecandidate = (event) => {
      if (!event.candidate || !event.candidate.candidate) return;
      sendCallSignal({
        callId: callRoomCode,
        senderId: uid,
        recipientId: peerId,
        type: "candidate",
        sdpMid: event.candidate.sdpMid ?? "0",
        sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0,
        candidate: event.candidate.candidate
      }).catch(() => {});
    };

    const syncConnectionState = () => {
      const iceState = pc.iceConnectionState;
      const connState = pc.connectionState;
      if (
        iceState === "connected" ||
        iceState === "completed" ||
        connState === "connected"
      ) {
        const pendingTimer = disconnectedTimersRef.current.get(peerId);
        if (pendingTimer !== undefined) {
          window.clearTimeout(pendingTimer);
          disconnectedTimersRef.current.delete(peerId);
        }
        iceRestartCountsRef.current.set(peerId, 0);
        setRtcStatus("connected");
      } else if (iceState === "checking" || connState === "connecting") {
        const pendingTimer = disconnectedTimersRef.current.get(peerId);
        if (pendingTimer !== undefined) {
          window.clearTimeout(pendingTimer);
          disconnectedTimersRef.current.delete(peerId);
        }
        setRtcStatus("connecting");
      } else if (iceState === "failed" || connState === "failed") {
        const pendingTimer = disconnectedTimersRef.current.get(peerId);
        if (pendingTimer !== undefined) {
          window.clearTimeout(pendingTimer);
          disconnectedTimersRef.current.delete(peerId);
        }
        setRtcStatus("reconnecting");
        const room = activeCallRef.current?.roomCode || callRoomCode;
        attemptIceRestart(peerId, pc, room, false);
      } else if (iceState === "disconnected" || connState === "disconnected") {
        setRtcStatus("reconnecting");
        if (!disconnectedTimersRef.current.has(peerId)) {
          const timerId = window.setTimeout(() => {
            disconnectedTimersRef.current.delete(peerId);
            if (
              pc.iceConnectionState === "disconnected" ||
              pc.iceConnectionState === "failed" ||
              pc.connectionState === "disconnected" ||
              pc.connectionState === "failed"
            ) {
              const room = activeCallRef.current?.roomCode || callRoomCode;
              attemptIceRestart(peerId, pc, room, false);
            }
          }, 5000);
          disconnectedTimersRef.current.set(peerId, timerId);
        }
      }
    };

    pc.oniceconnectionstatechange = syncConnectionState;
    pc.onconnectionstatechange = syncConnectionState;
    pc.onsignalingstatechange = () => {
      if (pc.signalingState === "stable") {
        syncRemoteVideoPresence();
        if (pendingOfferPeersRef.current.has(peerId)) {
          pendingOfferPeersRef.current.delete(peerId);
          const room = activeCallRef.current?.roomCode || callRoomCode;
          void sendOfferWithQueue(peerId, pc, room);
        }
      }
    };

    pc.ontrack = (event) => {
      let remoteStream = remoteStreamRef.current;
      if (!remoteStream) {
        remoteStream = new MediaStream();
        remoteStreamRef.current = remoteStream;
      }
      if (!remoteStream.getTracks().some((t) => t.id === event.track.id)) {
        remoteStream.addTrack(event.track);
      }
      if (event.track.kind === "audio") {
        event.track.enabled = true;
      }
      if (event.track.kind === "video") {
        event.track.onunmute = () => {
          syncRemoteVideoPresence();
          setMediaReadyTick((t) => t + 1);
        };
        event.track.onmute = () => {
          syncRemoteVideoPresence();
          setMediaReadyTick((t) => t + 1);
        };
        event.track.onended = () => {
          syncRemoteVideoPresence();
          setMediaReadyTick((t) => t + 1);
        };
        syncRemoteVideoPresence();
      } else {
        syncRemoteVideoPresence();
      }
      const liveVideos = remoteStream
        .getVideoTracks()
        .filter((t) => t.readyState === "live" && !t.muted);
      if (remoteVideoRef.current && liveVideos.length > 0) {
        const videoOnly = new MediaStream(liveVideos);
        remoteVideoOnlyStreamRef.current = videoOnly;
        remoteVideoRef.current.muted = true;
        remoteVideoRef.current.srcObject = videoOnly;
        remoteVideoRef.current.play().catch(() => {});
      } else if (remoteVideoRef.current && liveVideos.length === 0) {
        remoteVideoRef.current.srcObject = null;
      }
      if (remoteAudioRef.current) {
        remoteAudioRef.current.muted = false;
        remoteAudioRef.current.volume = 1;
        remoteAudioRef.current.srcObject = remoteStream;
        remoteAudioRef.current
          .play()
          .then(() => setAudioPlaybackBlocked(false))
          .catch(() => setAudioPlaybackBlocked(true));
      }
      if (recordingSessionRef.current && event.track.kind === "audio") {
        connectAudioTracksToRecorder(recordingSessionRef.current, remoteStream);
      }
      setMediaReadyTick((t) => t + 1);
      setRtcStatus("connected");
    };

    peerConnectionsRef.current.set(peerId, pc);
    return pc;
  };

  const flushPendingCandidates = async (peerId: string, pc: RTCPeerConnection) => {
    const queue = pendingCandidatesRef.current.get(peerId);
    if (!queue || queue.length === 0) return;
    pendingCandidatesRef.current.delete(peerId);
    for (const candidateInit of queue) {
      await pc.addIceCandidate(new RTCIceCandidate(candidateInit)).catch(() => {});
    }
  };

  // Sync participants and initiate WebRTC offers once local media setup settles
  useEffect(() => {
    if (!activeCall || activeCall.status !== "active") return;
    if (mediaSettledCallId !== activeCall.id) return;

    const remotePeers = (activeCall.participantIds || []).filter((id) => id && id !== uid);
    if (remotePeers.length === 0) {
      setRtcStatus("waiting");
      return;
    }

    remotePeers.forEach((peerId) => {
      const pc = getOrCreatePeerConnection(peerId, activeCall.roomCode, activeCall.callType);
      if (!pc) return;
      // Match Android deterministic offerer rule: uid < peerId initiates offer
      if (uid < peerId && !offeredPeersRef.current.has(peerId)) {
        offeredPeersRef.current.add(peerId);
        setRtcStatus("connecting");
        void sendOfferWithQueue(peerId, pc, activeCall.roomCode);
      }
    });
  }, [
    activeCall?.id,
    activeCall?.roomCode,
    activeCall?.status,
    activeCall?.callType,
    activeCall?.participantIds?.join(","),
    mediaSettledCallId,
    uid
  ]);

  useEffect(() => {
    if (
      activeCall?.status === "active" &&
      (rtcStatus === "connecting" || rtcStatus === "reconnecting")
    ) {
      const t = window.setTimeout(() => setCrossNetworkStalled(true), 7000);
      return () => window.clearTimeout(t);
    }
    setCrossNetworkStalled(false);
    return undefined;
  }, [activeCall?.id, activeCall?.status, rtcStatus]);

  useEffect(() => {
    if (!activeCall || activeCall.status === "ended") {
      diagnosticsSampleRef.current = null;
      return undefined;
    }

    let cancelled = false;
    const pollStats = async () => {
      const firstPc = Array.from(peerConnectionsRef.current.values())[0];
      if (!firstPc) {
        if (!cancelled) {
          setNetworkDiagnostics((prev) => ({
            ...prev,
            qualityTier: rtcStatus === "reconnecting" ? "poor" : rtcStatus === "connected" ? "good" : "connecting",
            hasTurnConfigured: iceConfig.hasTurnRelay
          }));
        }
        return;
      }
      try {
        const report = await firstPc.getStats();
        if (cancelled) return;
        const statsRecords: RtcStatLike[] = [];
        report.forEach((stat) => {
          statsRecords.push(stat as unknown as RtcStatLike);
        });
        const result = extractDiagnosticsFromStats(statsRecords, {
          rtcStatus,
          iceConnectionState: firstPc.iceConnectionState || "new",
          hasTurnConfigured: iceConfig.hasTurnRelay,
          previousSample: diagnosticsSampleRef.current
        });
        diagnosticsSampleRef.current = result.nextSample;
        setNetworkDiagnostics(result.diagnostics);
      } catch {
        // Ignore transient getStats failure while closing peer connection
      }
    };

    void pollStats();
    const timer = window.setInterval(() => {
      void pollStats();
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeCall?.id, activeCall?.status, rtcStatus, iceConfig.hasTurnRelay]);

  // Process incoming WebRTC signals sequentially after local media setup settles
  useEffect(() => {
    if (!activeCall || activeCall.status === "ended" || signals.length === 0) return;
    if (mediaSettledCallId !== activeCall.id) return;

    let cancelled = false;
    const callSnapshot = activeCall;

    signalChainRef.current = signalChainRef.current.then(async () => {
      if (cancelled) return;
      for (const signal of signals) {
        if (cancelled) return;
        const key =
          signal.id ||
          `${signal.senderId}:${signal.type}:${signal.sdp?.length || signal.candidate?.length || 0}`;
        if (processedSignalIdsRef.current.has(key)) continue;
        if (!signal.senderId || signal.senderId === uid) continue;
        if (signal.recipientId !== uid && signal.recipientId !== "all") continue;
        processedSignalIdsRef.current.add(key);

        if (signal.type === "offer" && signal.sdp) {
          const pc = getOrCreatePeerConnection(
            signal.senderId,
            callSnapshot.roomCode,
            callSnapshot.callType
          );
          if (!pc) continue;
          setRtcStatus("connecting");
          try {
            if (pc.signalingState !== "stable") {
              const isPolite = uid > signal.senderId;
              if (!isPolite) {
                continue;
              }
              await pc.setLocalDescription({ type: "rollback" });
            }
            await pc.setRemoteDescription(
              new RTCSessionDescription({ type: "offer", sdp: signal.sdp })
            );
            await flushPendingCandidates(signal.senderId, pc);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            syncRemoteVideoPresence();
            await sendCallSignal({
              callId: callSnapshot.roomCode,
              senderId: uid,
              recipientId: signal.senderId,
              type: "answer",
              sdp: answer.sdp || ""
            });
          } catch {
            // Ignore transient SDP errors
          }
        } else if (signal.type === "answer" && signal.sdp) {
          const pc = peerConnectionsRef.current.get(signal.senderId);
          if (!pc || pc.signalingState !== "have-local-offer") continue;
          try {
            await pc.setRemoteDescription(
              new RTCSessionDescription({ type: "answer", sdp: signal.sdp })
            );
            await flushPendingCandidates(signal.senderId, pc);
            syncRemoteVideoPresence();
          } catch {
            // Ignore transient SDP errors
          }
        } else if (signal.type === "candidate" && signal.candidate) {
          const candidateInit: RTCIceCandidateInit = {
            candidate: signal.candidate,
            sdpMid: signal.sdpMid ?? "0",
            sdpMLineIndex: signal.sdpMLineIndex ?? 0
          };
          const pc = peerConnectionsRef.current.get(signal.senderId);
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(candidateInit)).catch(() => {});
          } else {
            const list = pendingCandidatesRef.current.get(signal.senderId) || [];
            list.push(candidateInit);
            pendingCandidatesRef.current.set(signal.senderId, list);
          }
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [signals, activeCall?.id, activeCall?.roomCode, activeCall?.status, mediaSettledCallId, uid]);

  const handleJoinCall = async (e: React.FormEvent) => {
    e.preventDefault();
    void callAudio.activateFromGesture();
    if (!roomCodeInput.trim()) return;
    setBusy(true);
    try {
      const session = await joinCallSession(roomCodeInput, uid, userName);
      onActiveCallChange(session);
      setRoomCodeInput("");
      onNotify(`Joined ${session.roomCode}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not join call room.");
    } finally {
      setBusy(false);
    }
  };

  const handleStartCallClick = (
    callType: "audio" | "video" | "group",
    targetCreator?: CreatorProfile | null
  ) => {
    void callAudio.activateFromGesture();
    void onStartCall(callType, targetCreator);
  };

  const handleAnswerCallClick = (session: CallSession) => {
    void callAudio.activateFromGesture();
    unmuteAudioTracks();
    void onAnswerCall(session);
  };

  const replaceOrAddOutboundAudioTrack = async (
    nextTrack: MediaStreamTrack | null,
    owningStream: MediaStream | null
  ) => {
    const callSnapshot = activeCallRef.current;
    for (const [peerId, pc] of peerConnectionsRef.current.entries()) {
      const transceivers = pc.getTransceivers();
      const audioTransceiver = transceivers.find(
        (t) =>
          t.sender?.track?.kind === "audio" ||
          t.receiver?.track?.kind === "audio"
      );
      const audioSender =
        audioTransceiver?.sender ||
        pc
          .getSenders()
          .find((s) => s.track?.kind === "audio" || (!s.track && s.dtmf !== undefined)) ||
        null;

      let needsRenegotiation = false;
      if (nextTrack) {
        if (audioSender) {
          await audioSender.replaceTrack(nextTrack).catch(() => {});
        } else {
          const hostStream = owningStream || localStreamRef.current || new MediaStream([nextTrack]);
          pc.addTrack(nextTrack, hostStream);
          needsRenegotiation = true;
        }
      } else if (audioSender) {
        await audioSender.replaceTrack(null).catch(() => {});
      }

      if (needsRenegotiation && callSnapshot?.status === "active") {
        await sendOfferWithQueue(peerId, pc, callSnapshot.roomCode);
      }
    }
  };

  const replaceOrAddLocalVideoTrack = async (nextTrack: MediaStreamTrack | null) => {
    const callSnapshot = activeCallRef.current;
    for (const [peerId, pc] of peerConnectionsRef.current.entries()) {
      const transceivers = pc.getTransceivers();
      const videoTransceiver = transceivers.find(
        (t) =>
          t.sender?.track?.kind === "video" ||
          t.receiver?.track?.kind === "video"
      );
      const videoSender =
        videoTransceiver?.sender ||
        pc.getSenders().find((s) => s.track?.kind === "video") ||
        null;

      let needsRenegotiation = false;
      if (nextTrack) {
        if (videoSender) {
          await videoSender.replaceTrack(nextTrack).catch(() => {});
          if (
            videoTransceiver &&
            videoTransceiver.direction !== "sendrecv" &&
            videoTransceiver.direction !== "sendonly"
          ) {
            videoTransceiver.direction =
              videoTransceiver.direction === "recvonly" ? "sendrecv" : "sendonly";
            needsRenegotiation = true;
          }
        } else {
          const hostStream =
            (videoEffectsProcessorRef.current?.track === nextTrack
              ? videoEffectsProcessorRef.current.stream
              : null) ||
            localStreamRef.current ||
            screenStreamRef.current ||
            new MediaStream([nextTrack]);
          pc.addTrack(nextTrack, hostStream);
          needsRenegotiation = true;
        }
      } else {
        if (videoSender) {
          await videoSender.replaceTrack(null).catch(() => {});
        }
        if (videoTransceiver) {
          if (videoTransceiver.direction === "sendrecv") {
            videoTransceiver.direction = "recvonly";
            needsRenegotiation = true;
          } else if (videoTransceiver.direction === "sendonly") {
            videoTransceiver.direction = "inactive";
            needsRenegotiation = true;
          }
        }
      }

      if (needsRenegotiation && callSnapshot?.status === "active") {
        await sendOfferWithQueue(peerId, pc, callSnapshot.roomCode);
      }
    }
    setMediaReadyTick((t) => t + 1);
  };

  const createScreenAudioMix = async (
    screenAudioTrack: MediaStreamTrack
  ): Promise<{ track: MediaStreamTrack; stream: MediaStream } | null> => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      if (ctx.state === "suspended") {
        await ctx.resume().catch(() => {});
      }
      const dest = ctx.createMediaStreamDestination();
      const micGain = ctx.createGain();
      micGain.gain.value = micMuted ? 0 : 1;
      const screenGain = ctx.createGain();
      screenGain.gain.value = 1;

      const micTrack =
        localStreamRef.current?.getAudioTracks().find((t) => t.readyState === "live") || null;
      if (micTrack) {
        const micSource = ctx.createMediaStreamSource(new MediaStream([micTrack]));
        micSource.connect(micGain);
        micGain.connect(dest);
      }

      const screenSource = ctx.createMediaStreamSource(new MediaStream([screenAudioTrack]));
      screenSource.connect(screenGain);
      screenGain.connect(dest);

      const mixedTrack = dest.stream.getAudioTracks()[0];
      if (!mixedTrack) {
        ctx.close().catch(() => {});
        return null;
      }

      teardownScreenAudioMix();
      screenAudioMixRef.current = { ctx, micGain, screenGain, dest, mixedTrack };
      return { track: mixedTrack, stream: dest.stream };
    } catch (err) {
      logAudioIssue("screenAudioMix.init", err);
      return null;
    }
  };

  const stopScreenShare = async (restoreCamera = true) => {
    const existing = screenStreamRef.current;
    if (existing) {
      existing.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }

    if (screenAudioMixRef.current) {
      teardownScreenAudioMix();
      const rawMicTrack =
        localStreamRef.current?.getAudioTracks().find((t) => t.readyState === "live") || null;
      await replaceOrAddOutboundAudioTrack(rawMicTrack, localStreamRef.current);
    } else {
      setScreenAudioActive(false);
    }

    setIsScreenSharing(false);
    setIsLocalStageSpotlight(false);

    if (!restoreCamera) return;

    const callSnapshot = activeCallRef.current;
    const rawCamCandidate = resolvePostScreenShareVideoTrack({
      callType: callSnapshot?.callType || "video",
      cameraOff,
      cameraTracks: localStreamRef.current?.getVideoTracks() || []
    });

    if (rawCamCandidate) {
      rawCamCandidate.enabled = true;
      const effectiveTrack = getEffectiveLocalCameraTrack(false) || rawCamCandidate;
      await replaceOrAddLocalVideoTrack(effectiveTrack);
    } else {
      await replaceOrAddLocalVideoTrack(null);
    }
  };

  const handleToggleScreenShare = async () => {
    void callAudio.activateFromGesture();
    if (!activeCall) return;

    if (isScreenSharingRef.current || screenStreamRef.current) {
      await stopScreenShare(true);
      onNotify("Screen sharing stopped.");
      return;
    }

    if (!isDisplayMediaSupported()) {
      onNotify("Screen sharing is not supported in this browser.");
      return;
    }

    try {
      let screenStream: MediaStream;
      try {
        screenStream = await navigator.mediaDevices.getDisplayMedia(
          buildDisplayMediaConstraints(shareScreenWithAudio)
        );
      } catch (firstErr) {
        const errName = firstErr instanceof Error ? firstErr.name : "";
        if (errName === "NotAllowedError" || errName === "AbortError" || !shareScreenWithAudio) {
          throw firstErr;
        }
        screenStream = await navigator.mediaDevices.getDisplayMedia(
          buildDisplayMediaConstraints(false)
        );
      }

      const screenTrack = screenStream.getVideoTracks()[0];
      if (!screenTrack) {
        screenStream.getTracks().forEach((t) => t.stop());
        onNotify("No video track selected for screen sharing.");
        return;
      }

      try {
        screenTrack.contentHint = "detail";
      } catch {
        // Ignore on browsers that disallow contentHint
      }

      screenTrack.onended = () => {
        void stopScreenShare(true);
        onNotify("Screen sharing stopped.");
      };

      screenStreamRef.current = screenStream;
      setIsScreenSharing(true);

      const screenAudioTrack =
        screenStream.getAudioTracks().find((t) => t.readyState === "live") || null;
      let audioMixed = false;
      if (screenAudioTrack) {
        const mixed = await createScreenAudioMix(screenAudioTrack);
        if (mixed) {
          await replaceOrAddOutboundAudioTrack(mixed.track, mixed.stream);
          setScreenAudioActive(true);
          audioMixed = true;
          if (recordingSessionRef.current) {
            connectAudioTracksToRecorder(
              recordingSessionRef.current,
              new MediaStream([screenAudioTrack])
            );
          }
        }
        screenAudioTrack.onended = () => {
          if (!screenAudioMixRef.current) return;
          teardownScreenAudioMix();
          const rawMicTrack =
            localStreamRef.current?.getAudioTracks().find((t) => t.readyState === "live") || null;
          void replaceOrAddOutboundAudioTrack(rawMicTrack, localStreamRef.current);
        };
      }

      await replaceOrAddLocalVideoTrack(screenTrack);
      onNotify(
        audioMixed
          ? "Screen sharing with system/tab audio is active."
          : "Screen sharing is active."
      );
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name !== "NotAllowedError" && name !== "AbortError") {
        onNotify("Could not start screen sharing.");
      }
    }
  };

  const handleToggleMic = () => {
    void callAudio.activateFromGesture();
    const next = !micMuted;
    setMicMuted(next);
    if (screenAudioMixRef.current) {
      screenAudioMixRef.current.micGain.gain.value = next ? 0 : 1;
    }
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const applyMicProcessingSettings = async (
    nextSettings: MicAudioProcessingSettings,
    statusLabel: string
  ) => {
    const prevSettings = micProcessingRef.current;
    micProcessingRef.current = nextSettings;
    setNoiseSuppressionEnabled(nextSettings.noiseSuppression);
    setEchoCancellationEnabled(nextSettings.echoCancellation);

    const existingMicTrack =
      localStreamRef.current?.getAudioTracks().find((t) => t.readyState === "live") || null;
    if (!existingMicTrack) {
      onNotify(`${statusLabel}. Will apply when microphone connects.`);
      return;
    }

    setApplyingMicProcessing(true);
    try {
      const nextConstraints = buildMicAudioConstraints(nextSettings);
      let appliedInPlace = false;
      if (typeof existingMicTrack.applyConstraints === "function") {
        try {
          await existingMicTrack.applyConstraints(nextConstraints);
          const actual =
            typeof existingMicTrack.getSettings === "function"
              ? existingMicTrack.getSettings()
              : null;
          appliedInPlace = !needsAudioTrackConstraintReacquire(nextSettings, actual);
        } catch (err) {
          logAudioIssue("micTrack.applyConstraints", err, nextConstraints);
        }
      }

      if (appliedInPlace) {
        onNotify(statusLabel);
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        onNotify("Live microphone filter updates are not supported in this browser.");
        return;
      }

      const freshMicStream = await navigator.mediaDevices.getUserMedia({
        audio: nextConstraints,
        video: false
      });
      const newMicTrack = freshMicStream.getAudioTracks()[0];
      if (!newMicTrack) {
        freshMicStream.getTracks().forEach((t) => t.stop());
        onNotify("Could not refresh microphone audio track.");
        return;
      }

      newMicTrack.enabled = !micMuted;
      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach((oldTrack) => {
          localStreamRef.current?.removeTrack(oldTrack);
          oldTrack.stop();
        });
        localStreamRef.current.addTrack(newMicTrack);
      } else {
        localStreamRef.current = freshMicStream;
      }

      const screenAudioTrack = screenStreamRef.current
        ?.getAudioTracks()
        .find((t) => t.readyState === "live");
      if (screenAudioMixRef.current && screenAudioTrack) {
        const rebuiltMix = await createScreenAudioMix(screenAudioTrack);
        if (rebuiltMix) {
          await replaceOrAddOutboundAudioTrack(rebuiltMix.track, rebuiltMix.stream);
        }
      } else {
        await replaceOrAddOutboundAudioTrack(newMicTrack, localStreamRef.current);
      }

      if (recordingSessionRef.current) {
        connectAudioTracksToRecorder(recordingSessionRef.current, localStreamRef.current);
      }

      onNotify(statusLabel);
    } catch (err) {
      logAudioIssue("applyMicProcessingSettings", err, nextSettings);
      micProcessingRef.current = prevSettings;
      setNoiseSuppressionEnabled(prevSettings.noiseSuppression);
      setEchoCancellationEnabled(prevSettings.echoCancellation);
      onNotify("Could not update microphone audio processing on this device.");
    } finally {
      setApplyingMicProcessing(false);
    }
  };

  const handleToggleNoiseSuppression = () => {
    void callAudio.activateFromGesture();
    const nextValue = !noiseSuppressionEnabled;
    void applyMicProcessingSettings(
      {
        noiseSuppression: nextValue,
        echoCancellation: echoCancellationEnabled,
        autoGainControl: DEFAULT_MIC_PROCESSING_SETTINGS.autoGainControl
      },
      nextValue ? "Background noise suppression enabled." : "Background noise suppression disabled."
    );
  };

  const handleToggleEchoCancellation = () => {
    void callAudio.activateFromGesture();
    const nextValue = !echoCancellationEnabled;
    void applyMicProcessingSettings(
      {
        noiseSuppression: noiseSuppressionEnabled,
        echoCancellation: nextValue,
        autoGainControl: DEFAULT_MIC_PROCESSING_SETTINGS.autoGainControl
      },
      nextValue ? "Echo cancellation enabled." : "Echo cancellation disabled."
    );
  };

  const syncVideoEffectsPipeline = async (
    nextConfig: VideoEffectsConfig,
    cameraOffOverride = cameraOff
  ) => {
    videoEffectsConfigRef.current = nextConfig;
    const callSnapshot = activeCallRef.current;
    const rawCamTrack =
      localStreamRef.current?.getVideoTracks().find((t) => t.readyState === "live") || null;
    const wantsEffects =
      isVideoEffectsActive(nextConfig) &&
      !cameraOffOverride &&
      Boolean(rawCamTrack) &&
      callSnapshot?.callType !== "audio";

    if (!wantsEffects || !rawCamTrack) {
      const hadProcessor = Boolean(videoEffectsProcessorRef.current);
      teardownVideoEffects();
      if (hadProcessor && !isScreenSharingRef.current && !cameraOffOverride && rawCamTrack) {
        rawCamTrack.enabled = true;
        await replaceOrAddLocalVideoTrack(rawCamTrack);
      } else {
        setMediaReadyTick((t) => t + 1);
      }
      return;
    }

    rawCamTrack.enabled = true;
    const existing = videoEffectsProcessorRef.current;
    if (existing && existing.track.readyState === "live") {
      existing.updateConfig(nextConfig);
      setMediaReadyTick((t) => t + 1);
      return;
    }

    teardownVideoEffects();
    const proc = createVideoEffectsProcessor(rawCamTrack, nextConfig);
    if (!proc) {
      setBackgroundId("none");
      setColorFilterId("natural");
      onNotify("Virtual backgrounds are not supported in this browser.");
      return;
    }
    videoEffectsProcessorRef.current = proc;
    if (!isScreenSharingRef.current) {
      await replaceOrAddLocalVideoTrack(proc.track);
    } else {
      setMediaReadyTick((t) => t + 1);
    }
  };

  const handleSelectBackground = (nextBg: VirtualBackgroundId) => {
    void callAudio.activateFromGesture();
    if (nextBg === "custom" && !customBackgroundUrl) {
      customBgInputRef.current?.click();
      return;
    }
    setBackgroundId(nextBg);
    void syncVideoEffectsPipeline({
      backgroundId: nextBg,
      filterId: colorFilterId,
      customImageUrl: customBackgroundUrl
    });
  };

  const handleSelectColorFilter = (nextFilter: VideoColorFilterId) => {
    void callAudio.activateFromGesture();
    setColorFilterId(nextFilter);
    void syncVideoEffectsPipeline({
      backgroundId,
      filterId: nextFilter,
      customImageUrl: customBackgroundUrl
    });
  };

  const handleResetVideoEffects = () => {
    setBackgroundId("none");
    setColorFilterId("natural");
    void syncVideoEffectsPipeline({
      backgroundId: "none",
      filterId: "natural",
      customImageUrl: customBackgroundUrl
    });
    onNotify("Video background and filters reset to original.");
  };

  const handleCustomBackgroundFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const validation = validateCustomBackgroundFile(file);
    if (!validation.valid) {
      onNotify(validation.reason || "Invalid background image.");
      return;
    }

    if (customBgObjectUrlRef.current) {
      URL.revokeObjectURL(customBgObjectUrlRef.current);
    }
    const objectUrl = URL.createObjectURL(file);
    customBgObjectUrlRef.current = objectUrl;
    setCustomBackgroundUrl(objectUrl);
    setCustomBackgroundName(file.name);
    setBackgroundId("custom");
    void syncVideoEffectsPipeline({
      backgroundId: "custom",
      filterId: colorFilterId,
      customImageUrl: objectUrl
    });
    onNotify(`Custom background loaded: ${file.name}`);
  };

  const handleToggleCamera = () => {
    void callAudio.activateFromGesture();
    const next = !cameraOff;
    setCameraOff(next);
    if (!next && isScreenSharingRef.current) {
      void stopScreenShare(false).then(async () => {
        const camTrack = localStreamRef.current
          ?.getVideoTracks()
          .find((t) => t.readyState === "live");
        if (camTrack) {
          camTrack.enabled = true;
          await syncVideoEffectsPipeline(videoEffectsConfigRef.current, false);
          await replaceOrAddLocalVideoTrack(getEffectiveLocalCameraTrack(false) || camTrack);
        } else if (activeCallRef.current) {
          await handleRetryMediaPermissions();
        }
      });
      return;
    }
    const camTrack = localStreamRef.current
      ?.getVideoTracks()
      .find((t) => t.readyState === "live");
    if (camTrack) {
      camTrack.enabled = !next;
      if (next && localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
      void syncVideoEffectsPipeline(videoEffectsConfigRef.current, next);
      setMediaReadyTick((t) => t + 1);
    } else if (!next && activeCallRef.current) {
      void (async () => {
        if (!navigator.mediaDevices?.getUserMedia) return;
        const camAttempts: MediaStreamConstraints[] = [
          { video: { facingMode: "user" }, audio: false },
          { video: true, audio: false }
        ];
        for (const constraints of camAttempts) {
          try {
            const camStream = await navigator.mediaDevices.getUserMedia(constraints);
            const newCamTrack = camStream.getVideoTracks()[0];
            if (!newCamTrack) continue;
            if (localStreamRef.current) {
              localStreamRef.current.addTrack(newCamTrack);
            } else {
              localStreamRef.current = camStream;
            }
            setMediaError(null);
            await syncVideoEffectsPipeline(videoEffectsConfigRef.current, false);
            await replaceOrAddLocalVideoTrack(getEffectiveLocalCameraTrack(false) || newCamTrack);
            return;
          } catch {
            // Try fallback constraint
          }
        }
        setCameraOff(true);
        setMediaError("Camera permission was unavailable.");
        onNotify("Camera permission was unavailable.");
      })();
    }
  };

  const handleToggleRecording = async () => {
    void callAudio.activateFromGesture();
    if (!activeCall) return;

    if (recordingSessionRef.current) {
      stopActiveRecording(false);
      onNotify("Recording stopped. Download link is ready below.");
      return;
    }

    if (typeof MediaRecorder === "undefined") {
      onNotify("MediaRecorder is not supported in this browser.");
      return;
    }

    if (completedRecordingUrlRef.current) {
      URL.revokeObjectURL(completedRecordingUrlRef.current);
      completedRecordingUrlRef.current = null;
      setCompletedRecording(null);
    }

    const includeVideo = activeCall.callType !== "audio" || hasRemoteVideo || hasLiveLocalVideo;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    let audioCtx: AudioContext | null = null;
    let audioDest: MediaStreamAudioDestinationNode | null = null;
    const mixedStream = new MediaStream();

    if (AudioCtx) {
      try {
        audioCtx = new AudioCtx();
        if (audioCtx.state === "suspended") {
          await audioCtx.resume().catch(() => {});
        }
        audioDest = audioCtx.createMediaStreamDestination();
        audioDest.stream.getAudioTracks().forEach((t) => mixedStream.addTrack(t));
      } catch (err) {
        logAudioIssue("recordingAudioContext", err);
      }
    }

    let canvasTimer: number | null = null;
    if (includeVideo && typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = 960;
      canvas.height = 540;
      const ctx2d = canvas.getContext("2d");

      const drawFrame = () => {
        if (!ctx2d) return;
        ctx2d.fillStyle = "#070a12";
        ctx2d.fillRect(0, 0, canvas.width, canvas.height);

        const remoteVid = remoteVideoRef.current;
        const localVid = localVideoRef.current;
        const remoteReady = Boolean(
          remoteVid && remoteVid.readyState >= 2 && remoteVid.videoWidth > 0
        );
        const localReady = Boolean(
          localVid && localVid.readyState >= 2 && localVid.videoWidth > 0
        );

        if (remoteReady && remoteVid) {
          drawVideoCover(ctx2d, remoteVid, 0, 0, canvas.width, canvas.height);
          if (localReady && localVid) {
            const pipW = 192;
            const pipH = 120;
            const pipX = canvas.width - pipW - 20;
            const pipY = canvas.height - pipH - 20;
            ctx2d.fillStyle = "#050810";
            ctx2d.fillRect(pipX - 2, pipY - 2, pipW + 4, pipH + 4);
            drawVideoCover(ctx2d, localVid, pipX, pipY, pipW, pipH);
          }
        } else if (localReady && localVid) {
          drawVideoCover(ctx2d, localVid, 0, 0, canvas.width, canvas.height);
        } else {
          ctx2d.fillStyle = "#121a2d";
          ctx2d.fillRect(0, 0, canvas.width, canvas.height);
          ctx2d.fillStyle = "#f1f5f9";
          ctx2d.font = "600 26px Inter, system-ui, sans-serif";
          ctx2d.textAlign = "center";
          ctx2d.fillText(
            `${activePeerNameRef.current} · Room ${activeCall.roomCode}`,
            canvas.width / 2,
            canvas.height / 2
          );
        }
      };

      drawFrame();
      canvasTimer = window.setInterval(drawFrame, Math.round(1000 / 24));
      if (typeof canvas.captureStream === "function") {
        canvas
          .captureStream(24)
          .getVideoTracks()
          .forEach((t) => mixedStream.addTrack(t));
      }
    }

    if (mixedStream.getTracks().length === 0) {
      localStreamRef.current?.getTracks().forEach((t) => mixedStream.addTrack(t));
      remoteStreamRef.current?.getTracks().forEach((t) => mixedStream.addTrack(t));
    }

    if (mixedStream.getTracks().length === 0) {
      if (canvasTimer !== null) window.clearInterval(canvasTimer);
      audioCtx?.close().catch(() => {});
      onNotify("No active audio or video stream available to record yet.");
      return;
    }

    const mimeType = pickRecordingMimeType(mixedStream.getVideoTracks().length > 0);
    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(mixedStream, { mimeType })
        : new MediaRecorder(mixedStream);
    } catch (err) {
      if (canvasTimer !== null) window.clearInterval(canvasTimer);
      audioCtx?.close().catch(() => {});
      logAudioIssue("MediaRecorder.init", err);
      onNotify("Could not start call recording in this browser.");
      return;
    }

    const chunks: Blob[] = [];
    const startedAtMs = Date.now();
    const roomCode = activeCall.roomCode;

    const session: ActiveRecordingSession = {
      recorder,
      chunks,
      audioCtx,
      audioDest,
      connectedTrackIds: new Set<string>(),
      mixedStream,
      canvasTimer,
      timerInterval: null,
      startedAtMs,
      roomCode,
      mimeType: recorder.mimeType || mimeType
    };

    connectAudioTracksToRecorder(session, localStreamRef.current);
    connectAudioTracksToRecorder(session, screenStreamRef.current);
    connectAudioTracksToRecorder(session, remoteStreamRef.current);

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        session.chunks.push(event.data);
      }
    };

    recorder.onerror = () => {
      if (recordingSessionRef.current === session) {
        stopActiveRecording(false);
      }
      onNotify("Call recording encountered an unexpected browser error.");
    };

    recorder.onstop = () => {
      if (session.canvasTimer !== null) {
        window.clearInterval(session.canvasTimer);
        session.canvasTimer = null;
      }
      if (session.timerInterval !== null) {
        window.clearInterval(session.timerInterval);
        session.timerInterval = null;
      }
      session.mixedStream.getTracks().forEach((t) => t.stop());
      session.audioCtx?.close().catch(() => {});

      const finalMime = session.mimeType || session.recorder.mimeType || "video/webm";
      const blob = new Blob(session.chunks, { type: finalMime });
      if (blob.size === 0) {
        onNotify("Recording ended with no media data captured.");
        return;
      }

      if (completedRecordingUrlRef.current) {
        URL.revokeObjectURL(completedRecordingUrlRef.current);
      }
      const objectUrl = URL.createObjectURL(blob);
      completedRecordingUrlRef.current = objectUrl;

      const ext = finalMime.includes("mp4")
        ? "mp4"
        : finalMime.includes("ogg")
        ? "ogg"
        : "webm";
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const durationSec = Math.max(1, Math.round((Date.now() - session.startedAtMs) / 1000));

      setCompletedRecording({
        url: objectUrl,
        filename: `pulsecast-call-${session.roomCode}-${timestamp}.${ext}`,
        mimeType: finalMime,
        sizeBytes: blob.size,
        durationSec,
        roomCode: session.roomCode
      });
    };

    setRecordingSec(0);
    session.timerInterval = window.setInterval(() => {
      setRecordingSec(Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)));
    }, 500);

    recordingSessionRef.current = session;
    setIsRecording(true);
    recorder.start(1000);
    onNotify("Recording call audio & video locally...");
  };

  const handleEndCall = async () => {
    if (!activeCall) return;
    const target = activeCall;
    const finalElapsed = elapsedSec;
    callAudio.stopIncomingRingtone();
    callAudio.stopOutgoingRingback();
    onActiveCallChange(null);
    cleanupWebRtc();
    try {
      await endCallSession(target.id || target.roomCode, finalElapsed);
      onNotify(`Call ended (${formatDuration(finalElapsed)}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to close room.");
    }
  };

  const activePeerId = activeCall
    ? (activeCall.participantIds || []).find((id) => id !== uid) || activeCall.hostId
    : null;
  const activePeerProfile = activePeerId ? creatorsById.get(activePeerId) || null : null;
  const fallbackPeerName =
    activePeerProfile?.displayName ||
    (activeCall && activeCall.hostId !== uid
      ? activeCall.hostName
      : activeCall?.participantNames?.find((n) => n && n !== activeCall.hostName)) ||
    activeCall?.hostName ||
    "PulseCast Peer";

  const callerId = activeCall ? activeCall.hostId : null;
  const receiverId = activeCall
    ? (activeCall.participantIds || []).find((id) => id !== activeCall.hostId) ||
      (activeCall.hostId !== uid ? uid : null)
    : null;

  const callerFallbackName = activeCall?.hostName || "Caller";
  const receiverFallbackName =
    activeCall?.participantNames?.find((n) => n && n !== activeCall.hostName) ||
    (receiverId === uid ? userName : "Waiting for peer");

  const callerUser = useUser(
    callerId,
    callerId ? creatorsById.get(callerId) || null : null,
    callerFallbackName
  );
  const receiverUser = useUser(
    receiverId,
    receiverId ? creatorsById.get(receiverId) || null : null,
    receiverFallbackName
  );
  const activePeerUser = useUser(activePeerId, activePeerProfile, fallbackPeerName);
  const activePeerName = activePeerUser.displayName;
  activePeerNameRef.current = activePeerName;
  const hasLiveLocalVideo = Boolean(
    isScreenSharing ||
      (!cameraOff &&
        localStreamRef.current?.getVideoTracks().some((t) => t.readyState === "live"))
  );
  const hasVisibleVideoStage = Boolean(
    activeCall && (hasRemoteVideo || hasLiveLocalVideo)
  );
  const canSwapStageViews = hasRemoteVideo && hasLiveLocalVideo;
  const showLocalAsMain = hasLiveLocalVideo && (!hasRemoteVideo || isLocalStageSpotlight);
  const screenShareBadgeLabel = formatScreenShareStatusBadge(
    isScreenSharing,
    screenAudioActive
  );
  const activeVideoEffectsBadge = formatVideoEffectsBadge({
    backgroundId,
    filterId: colorFilterId,
    customImageUrl: customBackgroundUrl
  });
  const canAdjustVideoEffects = Boolean(
    activeCall && activeCall.callType !== "audio" && videoEffectsSupported
  );

  useEffect(() => {
    if ((!hasRemoteVideo || !hasLiveLocalVideo) && isLocalStageSpotlight) {
      setIsLocalStageSpotlight(false);
    }
  }, [hasRemoteVideo, hasLiveLocalVideo, isLocalStageSpotlight]);

  const renderVideoEffectsPanel = (inFullscreenOverlay: boolean) => (
    <div className={`video-fx-panel ${inFullscreenOverlay ? "is-overlay" : ""}`}>
      <div className="video-fx-header">
        <div>
          <div className="video-fx-title">
            <Sparkles size={15} />
            <span>Virtual Background &amp; Camera Filters</span>
            {activeVideoEffectsBadge && (
              <span className="badge green" style={{ fontSize: "0.72rem", padding: "3px 8px" }}>
                {activeVideoEffectsBadge}
              </span>
            )}
          </div>
          <div className="video-fx-subtitle">
            {isScreenSharing
              ? "Screen sharing is active — camera effects resume when you return to camera view."
              : cameraOff
              ? "Turn on your camera to preview virtual backgrounds and color filters live."
              : "Applied live to your camera feed for both you and call participants."}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {activeVideoEffectsBadge && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleResetVideoEffects}
            >
              <RotateCcw size={13} />
              Reset
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setShowVideoEffectsPanel(false)}
            aria-label="Close background and filter controls"
          >
            <X size={14} />
            Close
          </button>
        </div>
      </div>

      <div className="video-fx-section">
        <div className="video-fx-label">Background</div>
        <div className="video-fx-grid">
          {VIRTUAL_BACKGROUND_OPTIONS.map((opt) => {
            const selected = backgroundId === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={selected}
                className={`video-fx-chip ${selected ? "active" : ""}`}
                onClick={() => handleSelectBackground(opt.id)}
              >
                <span
                  className={`video-fx-swatch ${opt.kind === "blur" ? "is-blur" : ""}`}
                  style={{ background: opt.previewGradient }}
                />
                <span>{opt.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            aria-pressed={backgroundId === "custom" && Boolean(customBackgroundUrl)}
            className={`video-fx-chip ${
              backgroundId === "custom" && customBackgroundUrl ? "active" : ""
            }`}
            onClick={() => customBgInputRef.current?.click()}
            title={
              customBackgroundName
                ? `Current: ${customBackgroundName}. Click to change custom image`
                : "Upload a custom background image"
            }
          >
            <span
              className="video-fx-swatch"
              style={
                customBackgroundUrl
                  ? {
                      backgroundImage: `url(${customBackgroundUrl})`,
                      backgroundSize: "cover",
                      backgroundPosition: "center"
                    }
                  : { background: "rgba(34, 211, 238, 0.14)" }
              }
            >
              {!customBackgroundUrl && <ImagePlus size={13} />}
            </span>
            <span>{customBackgroundUrl ? "Custom Image" : "Upload Image"}</span>
          </button>

          {customBackgroundUrl && (
            <button
              type="button"
              className="video-fx-chip"
              onClick={() => customBgInputRef.current?.click()}
              title="Choose a different custom background image"
            >
              <ImagePlus size={14} />
              <span>Change Photo</span>
            </button>
          )}
        </div>
      </div>

      <div className="video-fx-section">
        <div className="video-fx-label">Camera Filter</div>
        <div className="video-fx-grid">
          {VIDEO_COLOR_FILTER_OPTIONS.map((filter) => {
            const selected = colorFilterId === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                aria-pressed={selected}
                className={`video-fx-chip ${selected ? "active" : ""}`}
                onClick={() => handleSelectColorFilter(filter.id)}
              >
                <span
                  className="video-fx-swatch"
                  style={{ background: filter.swatchGradient }}
                />
                <span>{filter.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audio & Video Calls</h1>
          <p className="page-subtitle">
            Ring creators across Android & Web with live two-way voice, video, and instant answer controls.
          </p>
        </div>
        <span
          className={`badge ${audioUiState === "Active" ? "green" : "violet"}`}
          aria-live="polite"
        >
          <Volume2 size={14} />
          Audio: {audioUiState}
        </span>
      </div>

      {audioSuspendedAfterAttempt && (
        <section
          className="card"
          style={{
            marginBottom: 18,
            borderColor: "var(--border-accent)",
            background: "rgba(34, 211, 238, 0.1)",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: "rgba(34, 211, 238, 0.18)",
                color: "var(--accent-cyan)",
                display: "grid",
                placeItems: "center",
                flexShrink: 0
              }}
            >
              <Volume2 size={20} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                Audio Output Suspended
              </div>
              <div style={{ color: "var(--text-secondary)", fontSize: "0.84rem" }}>
                Your browser kept the audio engine suspended after your last tap. Tap to activate ringtones and call audio.
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={activatingAudio}
            onClick={handleTapToActivateAudio}
          >
            <Volume2 size={16} />
            {activatingAudio ? "Activating Audio..." : "Tap to Activate Audio"}
          </button>
        </section>
      )}

      {completedRecording && (
        <section
          className="card"
          style={{
            marginBottom: 18,
            borderColor: "rgba(16, 185, 129, 0.45)",
            background: "rgba(16, 185, 129, 0.1)",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: "rgba(16, 185, 129, 0.18)",
                color: "#6ee7b7",
                display: "grid",
                placeItems: "center",
                flexShrink: 0
              }}
            >
              <Download size={20} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                Call Recording Ready ({completedRecording.roomCode})
              </div>
              <div style={{ color: "var(--text-secondary)", fontSize: "0.84rem" }}>
                Duration {formatDuration(completedRecording.durationSec)} ·{" "}
                {formatRecordingSize(completedRecording.sizeBytes)} · Local recording ready for download
              </div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <a
              href={completedRecording.url}
              download={completedRecording.filename}
              className="btn btn-primary btn-sm"
            >
              <Download size={15} />
              Download Recording
            </a>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleDismissRecording}
              aria-label="Dismiss recording"
            >
              <X size={15} />
              Dismiss
            </button>
          </div>
        </section>
      )}

      {activeCall && (
        <section className="call-stage">
          <audio
            ref={remoteAudioRef}
            autoPlay
            playsInline
            style={{ position: "absolute", width: 0, height: 0, opacity: 0, pointerEvents: "none" }}
          />

          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <UserAvatar
                displayName={activePeerName}
                photoUrl={activePeerUser.photoUrl}
                avatarBase64={activePeerUser.avatarBase64}
                isOnline={activePeerUser.isOnline}
                isGroup={activeCall.callType === "group"}
                size={54}
              />
              <div>
                <span className={`badge ${rtcStatus === "connected" ? "green" : "violet"}`}>
                  <Radio size={13} />
                  {activeCall.status === "ringing"
                    ? `RINGING ${activePeerName.toUpperCase()}...`
                    : rtcStatus === "connected"
                    ? `CONNECTED LIVE · ${(activeCall.callType || "video").toUpperCase()}`
                    : `${rtcStatus.toUpperCase()} · ${(activeCall.callType || "video").toUpperCase()}`}
                </span>
                {screenShareBadgeLabel && (
                  <span
                    className="badge green"
                    style={{ marginLeft: 8 }}
                  >
                    <MonitorUp size={13} />
                    {screenShareBadgeLabel}
                  </span>
                )}
                {activeVideoEffectsBadge && !isScreenSharing && activeCall.callType !== "audio" && (
                  <span
                    className="badge violet"
                    style={{ marginLeft: 8 }}
                  >
                    <Sparkles size={13} />
                    {activeVideoEffectsBadge}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setShowDiagnosticsPanel((prev) => !prev)}
                  className={`badge ${
                    networkDiagnostics.qualityTier === "excellent" ||
                    networkDiagnostics.qualityTier === "good"
                      ? "green"
                      : "violet"
                  }`}
                  style={{
                    marginLeft: 8,
                    cursor: "pointer",
                    borderColor:
                      networkDiagnostics.qualityTier === "poor"
                        ? "rgba(248, 113, 113, 0.55)"
                        : undefined,
                    color:
                      networkDiagnostics.qualityTier === "poor" ? "#fca5a5" : undefined
                  }}
                  title="Toggle live call network diagnostics"
                >
                  <Activity size={13} />
                  {formatNetworkBadgeLabel(networkDiagnostics)}
                </button>
                <h2 style={{ marginTop: 6 }}>{activePeerName}</h2>
                <div style={{ color: "var(--text-secondary)", fontSize: "0.85rem", marginTop: 2 }}>
                  Room {activeCall.roomCode} · Participants:{" "}
                  {(activeCall.participantNames || [userName]).join(", ")}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {isRecording && (
                <span
                  className="badge"
                  style={{
                    background: "rgba(239, 68, 68, 0.2)",
                    color: "#fca5a5",
                    border: "1px solid rgba(239, 68, 68, 0.45)",
                    fontSize: "0.85rem",
                    padding: "6px 12px"
                  }}
                >
                  <Disc size={13} />
                  REC {formatDuration(recordingSec)}
                </span>
              )}
              <span
                role="timer"
                aria-label="Call duration"
                className={`badge ${activeCall.status === "active" ? "green" : "violet"}`}
                style={{
                  fontSize: "0.95rem",
                  padding: "6px 14px",
                  fontVariantNumeric: "tabular-nums"
                }}
              >
                <Clock size={14} />
                {activeCall.status === "active"
                  ? formatCallDuration(elapsedSec)
                  : "00:00 · Ringing"}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  navigator.clipboard?.writeText(activeCall.roomCode);
                  onNotify(`Copied room code ${activeCall.roomCode}`);
                }}
              >
                <Copy size={14} />
                Copy Code
              </button>
            </div>
          </div>

          <div
            ref={videoStageRef}
            className={`call-video-stage ${hasVisibleVideoStage ? "has-video" : ""} ${
              isCallFullscreen ? "is-fullscreen" : ""
            }`}
          >
            {hasRemoteVideo && (
              <video
                ref={remoteVideoRef}
                className={
                  showLocalAsMain
                    ? `call-pip-video ${canSwapStageViews ? "clickable" : ""}`
                    : `camera-preview ${videoFitMode === "cover" ? "fit-fill" : ""}`
                }
                autoPlay
                muted
                playsInline
                title={
                  showLocalAsMain && canSwapStageViews
                    ? "Tap to bring participant video to main stage"
                    : undefined
                }
                onClick={
                  showLocalAsMain && canSwapStageViews
                    ? () => setIsLocalStageSpotlight(false)
                    : undefined
                }
              />
            )}

            {hasLiveLocalVideo && (
              <video
                ref={localVideoRef}
                className={
                  showLocalAsMain
                    ? `camera-preview ${videoFitMode === "cover" ? "fit-fill" : ""}`
                    : `call-pip-video ${isScreenSharing ? "is-screen-share" : ""} ${
                        canSwapStageViews ? "clickable" : ""
                      }`
                }
                autoPlay
                muted
                playsInline
                style={{ transform: isScreenSharing ? undefined : "scaleX(-1)" }}
                title={
                  !showLocalAsMain && canSwapStageViews
                    ? isScreenSharing
                      ? "Tap to spotlight your shared screen"
                      : "Tap to spotlight your camera"
                    : undefined
                }
                onClick={
                  !showLocalAsMain && canSwapStageViews
                    ? () => setIsLocalStageSpotlight(true)
                    : undefined
                }
              />
            )}

            {hasVisibleVideoStage && (
              <div className="call-stage-toolbar">
                {isScreenSharing && (
                  <button
                    type="button"
                    className="call-stage-tool-btn danger"
                    onClick={() => void handleToggleScreenShare()}
                    title="Stop screen sharing"
                  >
                    <MonitorOff size={14} />
                    Stop Sharing
                  </button>
                )}
                {canAdjustVideoEffects && !isScreenSharing && (
                  <button
                    type="button"
                    className={`call-stage-tool-btn ${
                      showVideoEffectsPanel || activeVideoEffectsBadge ? "active" : ""
                    }`}
                    aria-pressed={showVideoEffectsPanel}
                    onClick={() => setShowVideoEffectsPanel((prev) => !prev)}
                    title="Virtual background blur, custom backdrop, and camera filters"
                  >
                    <Sparkles size={14} />
                    Effects
                  </button>
                )}
                {canSwapStageViews && (
                  <button
                    type="button"
                    className="call-stage-tool-btn"
                    onClick={() => setIsLocalStageSpotlight((prev) => !prev)}
                    title="Swap main view and picture-in-picture"
                  >
                    <ArrowLeftRight size={14} />
                    Swap View
                  </button>
                )}
                <button
                  type="button"
                  className="call-stage-tool-btn"
                  onClick={() =>
                    setVideoFitMode((prev) => (prev === "contain" ? "cover" : "contain"))
                  }
                  title={
                    videoFitMode === "contain"
                      ? "Zoom video to fill stage"
                      : "Fit entire video inside stage"
                  }
                >
                  <Scan size={14} />
                  {videoFitMode === "contain" ? "Full View" : "Zoom Fill"}
                </button>
                <button
                  type="button"
                  className="call-stage-tool-btn"
                  onClick={handleToggleCallFullscreen}
                  title={isCallFullscreen ? "Exit fullscreen" : "Expand fullscreen"}
                  aria-label={isCallFullscreen ? "Exit fullscreen" : "Expand fullscreen"}
                >
                  {isCallFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                  {isCallFullscreen ? "Exit" : "Fullscreen"}
                </button>
              </div>
            )}

            <div
              className={
                hasVisibleVideoStage
                  ? "call-avatar-overlay floating"
                  : "call-avatar-overlay stage"
              }
              aria-label="Call participants avatars"
            >
              <div className="call-avatar-participant">
                <UserAvatar
                  displayName={callerUser.displayName}
                  photoUrl={callerUser.photoUrl}
                  avatarBase64={callerUser.avatarBase64}
                  isOnline={callerUser.isOnline || activeCall.status !== "ended"}
                  size={hasVisibleVideoStage ? 38 : 64}
                />
                <div className="call-avatar-meta">
                  <span className="call-avatar-role">Caller</span>
                  <span className="call-avatar-name">{callerUser.displayName}</span>
                </div>
              </div>

              <div
                className="call-avatar-divider"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {activeCall.status === "active"
                  ? `Live · ${formatCallDuration(elapsedSec)}`
                  : "Ringing…"}
              </div>

              <div className="call-avatar-participant">
                <UserAvatar
                  displayName={receiverId ? receiverUser.displayName : "Open Room"}
                  photoUrl={receiverId ? receiverUser.photoUrl : null}
                  avatarBase64={receiverId ? receiverUser.avatarBase64 : null}
                  isOnline={receiverId ? receiverUser.isOnline || activeCall.status === "active" : false}
                  isGroup={activeCall.callType === "group" && !receiverId}
                  size={hasVisibleVideoStage ? 38 : 64}
                />
                <div className="call-avatar-meta">
                  <span className="call-avatar-role">Receiver</span>
                  <span className="call-avatar-name">
                    {receiverId ? receiverUser.displayName : "Waiting to join"}
                  </span>
                </div>
              </div>
            </div>

            {isCallFullscreen && showVideoEffectsPanel && canAdjustVideoEffects && renderVideoEffectsPanel(true)}
          </div>

          <input
            ref={customBgInputRef}
            type="file"
            accept="image/*"
            onChange={handleCustomBackgroundFileChange}
            style={{ display: "none" }}
          />

          {!isCallFullscreen && showVideoEffectsPanel && canAdjustVideoEffects && renderVideoEffectsPanel(false)}

          {mediaError && (
            <div
              style={{
                marginTop: 14,
                padding: 12,
                borderRadius: 12,
                background: "rgba(245, 158, 11, 0.12)",
                color: "#fde68a",
                fontSize: "0.85rem",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10
              }}
            >
              <span>{mediaError}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleRetryMediaPermissions}
              >
                <Mic size={14} />
                Retry Mic &amp; Camera
              </button>
            </div>
          )}

          {(audioPlaybackBlocked || audioContextBlocked) && !audioSuspendedAfterAttempt && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 12,
                background: "rgba(34, 211, 238, 0.12)",
                border: "1px solid var(--border-accent)",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                fontSize: "0.85rem"
              }}
            >
              <span>Browser audio output is suspended by autoplay policy.</span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={activatingAudio}
                onClick={handleTapToActivateAudio}
              >
                <Volume2 size={14} />
                {activatingAudio ? "Activating Audio..." : "Tap to Activate Audio"}
              </button>
            </div>
          )}

          {crossNetworkStalled && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 12,
                background: "rgba(245, 158, 11, 0.12)",
                border: "1px solid rgba(245, 158, 11, 0.35)",
                color: "#fde68a",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                fontSize: "0.85rem"
              }}
            >
              <span>
                {iceConfig.hasTurnRelay
                  ? "Cross-network connection is taking longer than expected. Tap Reconnect Call to refresh ICE relay."
                  : "Cross-network connection is blocked by NAT/mobile data without a TURN relay. Configure a TURN server in Admin → Network & TURN, then reconnect."}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleReconnectCall}
              >
                <RefreshCw size={14} />
                Reconnect Call
              </button>
            </div>
          )}

          {showDiagnosticsPanel && (
            <div
              style={{
                marginTop: 12,
                padding: 14,
                borderRadius: 14,
                background: "rgba(15, 23, 42, 0.85)",
                border: "1px solid rgba(148, 163, 184, 0.25)",
                display: "grid",
                gap: 10
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: "0.9rem" }}>
                  <Activity size={15} />
                  <span>Live Network Diagnostics</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleReconnectCall}
                  >
                    <RefreshCw size={13} />
                    Refresh ICE Route
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setShowDiagnosticsPanel(false)}
                    aria-label="Close network diagnostics"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
              <DualNetworkMetricGauges
                rttMs={networkDiagnostics.rttMs}
                packetLossPct={networkDiagnostics.packetLossPct}
                compact
              />
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
                  gap: 10,
                  fontSize: "0.82rem"
                }}
              >
                <div style={{ padding: 10, borderRadius: 10, background: "rgba(255,255,255,0.04)" }}>
                  <div style={{ color: "var(--text-secondary)" }}>Quality</div>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>
                    {formatQualityLabel(networkDiagnostics.qualityTier)}
                  </div>
                </div>
                <div style={{ padding: 10, borderRadius: 10, background: "rgba(255,255,255,0.04)" }}>
                  <div style={{ color: "var(--text-secondary)" }}>ICE Route</div>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>
                    {formatIceRouteLabel(networkDiagnostics.routeType)}
                    {networkDiagnostics.localCandidateType && networkDiagnostics.remoteCandidateType
                      ? ` (${networkDiagnostics.localCandidateType} → ${networkDiagnostics.remoteCandidateType})`
                      : ""}
                  </div>
                </div>
                <div style={{ padding: 10, borderRadius: 10, background: "rgba(255,255,255,0.04)" }}>
                  <div style={{ color: "var(--text-secondary)" }}>Latency (RTT)</div>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>
                    {networkDiagnostics.rttMs !== null ? `${networkDiagnostics.rttMs} ms` : "Measuring..."}
                  </div>
                </div>
                <div style={{ padding: 10, borderRadius: 10, background: "rgba(255,255,255,0.04)" }}>
                  <div style={{ color: "var(--text-secondary)" }}>Packet Loss</div>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>
                    {networkDiagnostics.packetLossPct !== null
                      ? `${networkDiagnostics.packetLossPct}%`
                      : "0.0%"}
                  </div>
                </div>
                <div style={{ padding: 10, borderRadius: 10, background: "rgba(255,255,255,0.04)" }}>
                  <div style={{ color: "var(--text-secondary)" }}>Bitrate</div>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>
                    {networkDiagnostics.kbps !== null ? `${networkDiagnostics.kbps} kbps` : "Calculating..."}
                  </div>
                </div>
                <div style={{ padding: 10, borderRadius: 10, background: "rgba(255,255,255,0.04)" }}>
                  <div style={{ color: "var(--text-secondary)" }}>TURN Relay</div>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>
                    {iceConfig.hasTurnRelay ? "Configured" : "STUN only (LAN/open NAT)"}
                  </div>
                </div>
              </div>
              <StunTurnProbePanel
                result={stunTurnProbe}
                hasTurnConfigured={iceConfig.hasTurnRelay}
                onRunProbe={handleRunStunTurnProbe}
                title="Active Call STUN / TURN Path Test"
              />
            </div>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 18 }}>
            {activeCall.status === "ringing" && activeCall.hostId !== uid && (
              <>
                <button
                  type="button"
                  className="btn btn-answer"
                  onClick={() => handleAnswerCallClick(activeCall)}
                >
                  <Check size={17} />
                  Answer Call
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => onDeclineCall(activeCall)}
                >
                  <PhoneOff size={17} />
                  Decline
                </button>
              </>
            )}
            <button type="button" className="btn btn-secondary" onClick={handleToggleMic}>
              {micMuted ? <MicOff size={17} /> : <Mic size={17} />}
              {micMuted ? "Unmute Mic" : "Mute Mic"}
            </button>
            {activeCall.callType !== "audio" && (
              <button type="button" className="btn btn-secondary" onClick={handleToggleCamera}>
                {cameraOff ? <VideoOff size={17} /> : <Video size={17} />}
                {cameraOff ? "Turn Camera On" : "Turn Camera Off"}
              </button>
            )}
            {activeCall.callType !== "audio" && (
              <button
                type="button"
                className={`btn ${
                  showVideoEffectsPanel || activeVideoEffectsBadge ? "btn-primary" : "btn-secondary"
                }`}
                aria-expanded={showVideoEffectsPanel}
                disabled={!videoEffectsSupported}
                title={
                  videoEffectsSupported
                    ? "Virtual background blur, custom images, and camera filters"
                    : "Video effects are unavailable in this browser"
                }
                onClick={() => setShowVideoEffectsPanel((prev) => !prev)}
              >
                <Sparkles size={17} />
                {activeVideoEffectsBadge ? `Effects · ${activeVideoEffectsBadge}` : "Background & Filters"}
              </button>
            )}
            <button
              type="button"
              className={`btn ${isScreenSharing ? "btn-primary" : "btn-secondary"}`}
              aria-pressed={isScreenSharing}
              disabled={!screenShareSupported && !isScreenSharing}
              title={
                screenShareSupported
                  ? isScreenSharing
                    ? "Stop screen sharing"
                    : "Share your screen, window, or browser tab"
                  : "Screen sharing is unavailable in this browser"
              }
              onClick={() => void handleToggleScreenShare()}
            >
              {isScreenSharing ? <MonitorOff size={17} /> : <MonitorUp size={17} />}
              {isScreenSharing ? "Stop Sharing" : "Share Screen"}
            </button>
            {screenShareSupported && !isScreenSharing && (
              <button
                type="button"
                className="btn btn-secondary"
                aria-pressed={shareScreenWithAudio}
                style={
                  shareScreenWithAudio
                    ? { borderColor: "var(--border-accent)" }
                    : undefined
                }
                title="Include browser tab or system audio when sharing screen"
                onClick={() => setShareScreenWithAudio((prev) => !prev)}
              >
                {shareScreenWithAudio ? <Volume2 size={17} /> : <VolumeX size={17} />}
                {shareScreenWithAudio ? "Screen Audio: On" : "Screen Audio: Off"}
              </button>
            )}
            <button
              type="button"
              className={`btn ${isRecording ? "btn-danger" : "btn-secondary"}`}
              onClick={() => void handleToggleRecording()}
            >
              {isRecording ? <Square size={16} /> : <Disc size={17} />}
              {isRecording
                ? `Stop Recording (${formatDuration(recordingSec)})`
                : "Record Call"}
            </button>
            <button type="button" className="btn btn-danger" onClick={handleEndCall}>
              <PhoneOff size={17} />
              End Call
            </button>
          </div>

          <div className="call-audio-dsp-bar" aria-label="Microphone audio processing controls">
            <div className="call-audio-dsp-info">
              <span className="call-audio-dsp-label">
                <AudioLines size={14} />
                Mic Audio Processing
              </span>
              <span className="badge violet" style={{ fontSize: "0.72rem", padding: "3px 9px" }}>
                {formatMicProcessingStatusBadge({
                  noiseSuppression: noiseSuppressionEnabled,
                  echoCancellation: echoCancellationEnabled
                })}
              </span>
            </div>

            <div className="call-audio-dsp-actions">
              <button
                type="button"
                className={`dsp-toggle-pill ${noiseSuppressionEnabled ? "active" : ""}`}
                aria-pressed={noiseSuppressionEnabled}
                disabled={!audioProcessingCapabilities.noiseSuppression || applyingMicProcessing}
                title={
                  audioProcessingCapabilities.noiseSuppression
                    ? "Reduce background fan, keyboard, and room noise on your microphone"
                    : "Noise suppression is unsupported in this browser"
                }
                onClick={handleToggleNoiseSuppression}
              >
                <AudioLines size={14} />
                <span>Noise Suppression: {noiseSuppressionEnabled ? "On" : "Off"}</span>
              </button>

              <button
                type="button"
                className={`dsp-toggle-pill ${echoCancellationEnabled ? "active" : ""}`}
                aria-pressed={echoCancellationEnabled}
                disabled={!audioProcessingCapabilities.echoCancellation || applyingMicProcessing}
                title={
                  audioProcessingCapabilities.echoCancellation
                    ? "Prevent speaker audio from echoing back into your microphone"
                    : "Echo cancellation is unsupported in this browser"
                }
                onClick={handleToggleEchoCancellation}
              >
                <Waves size={14} />
                <span>Echo Cancellation: {echoCancellationEnabled ? "On" : "Off"}</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {otherCreators.length > 0 && (
        <section className="card" style={{ marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <div>
              <h3 style={{ marginBottom: 4 }}>Call People Directly ({otherCreators.length})</h3>
              <div style={{ fontSize: "0.84rem", color: "var(--text-secondary)" }}>
                Tap a creator to view their profile photo or start an Audio / Video call that rings on their device.
              </div>
            </div>
          </div>

          <div className="creator-strip">
            {otherCreators.map((creator) => {
              const online = resolveIsUserOnline(
                creator.isOnline,
                creator.lastActiveAt,
                creator.updatedAt
              );
              return (
                <div key={creator.userId} className="creator-call-card">
                  <div
                    style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}
                    onClick={() => onOpenCreatorProfile(creator)}
                  >
                    <UserAvatar
                      displayName={creator.displayName}
                      photoUrl={creator.photoUrl}
                      avatarBase64={creator.avatarBase64}
                      isOnline={online}
                      size={44}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 700,
                          fontSize: "0.94rem",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis"
                        }}
                      >
                        {creator.displayName}
                      </div>
                      <div style={{ fontSize: "0.78rem", color: "var(--accent-cyan)" }}>
                        @{creator.handle} · {online ? "Online" : "Offline"}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => handleStartCallClick("audio", creator)}
                    >
                      <Phone size={14} />
                      Audio
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => handleStartCallClick("video", creator)}
                    >
                      <Video size={14} />
                      Video
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="calls-grid">
        <section className="card">
          <h3 style={{ marginBottom: 8 }}>Start a New Call Room</h3>
          <p style={{ color: "var(--text-secondary)", fontSize: "0.88rem", margin: "0 0 12px" }}>
            {selectedTargetCreator
              ? `Ringing ${selectedTargetCreator.displayName} directly.`
              : "Pick a creator to ring them directly, or use Open Room (Code Only)."}
          </p>

          {otherCreators.length > 0 && (
            <div className="chip-row" style={{ marginBottom: 14 }}>
              <button
                type="button"
                className={`chip ${selectedTargetCreator === null ? "active" : ""}`}
                onClick={() => setSelectedTargetId(null)}
              >
                Open Room (Code Only)
              </button>
              {otherCreators.map((c) => {
                const isSelected = selectedTargetId === c.userId;
                return (
                  <button
                    key={c.userId}
                    type="button"
                    className={`chip ${isSelected ? "active" : ""}`}
                    style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                    onClick={() => {
                      setPendingCallTypePrompt(null);
                      setSelectedTargetId(isSelected ? null : c.userId);
                    }}
                  >
                    <UserAvatar
                      displayName={c.displayName}
                      photoUrl={c.photoUrl}
                      avatarBase64={c.avatarBase64}
                      showStatus={false}
                      size={20}
                    />
                    {c.displayName}
                  </button>
                );
              })}
            </div>
          )}

          {pendingCallTypePrompt && otherCreators.length > 0 && (
            <div
              style={{
                marginBottom: 14,
                padding: 12,
                borderRadius: 12,
                background: "rgba(34, 211, 238, 0.1)",
                border: "1px solid var(--border-accent)",
                display: "flex",
                flexDirection: "column",
                gap: 8
              }}
            >
              <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>
                Select who to ring ({pendingCallTypePrompt === "audio" ? "Audio" : "Video"}), or create an Open Room:
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {otherCreators.map((c) => (
                  <button
                    key={c.userId}
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      const type = pendingCallTypePrompt;
                      setPendingCallTypePrompt(null);
                      setSelectedTargetId(c.userId);
                      handleStartCallClick(type, c);
                    }}
                  >
                    {pendingCallTypePrompt === "audio" ? <Phone size={13} /> : <Video size={13} />}
                    Ring {c.displayName}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    const type = pendingCallTypePrompt;
                    setPendingCallTypePrompt(null);
                    handleStartCallClick(type, null);
                  }}
                >
                  Open Room (Code Only)
                </button>
              </div>
            </div>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => {
                if (!selectedTargetCreator && otherCreators.length > 0) {
                  void callAudio.activateFromGesture();
                  setPendingCallTypePrompt("video");
                } else {
                  handleStartCallClick("video", selectedTargetCreator);
                }
              }}
            >
              <Video size={16} />
              {selectedTargetCreator ? "Call Video" : "Video Call"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => {
                if (!selectedTargetCreator && otherCreators.length > 0) {
                  void callAudio.activateFromGesture();
                  setPendingCallTypePrompt("audio");
                } else {
                  handleStartCallClick("audio", selectedTargetCreator);
                }
              }}
            >
              <Phone size={16} />
              {selectedTargetCreator ? "Call Audio" : "Audio Call"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => handleStartCallClick("group", selectedTargetCreator)}
            >
              <Users size={16} />
              Group Room
            </button>
          </div>
        </section>

        <section className="card">
          <h3 style={{ marginBottom: 8 }}>Join by Room Code</h3>
          <p style={{ color: "var(--text-secondary)", fontSize: "0.88rem", margin: "0 0 16px" }}>
            Enter a room code shared from another PulseCast user.
          </p>
          <form onSubmit={handleJoinCall} style={{ display: "flex", gap: 10 }}>
            <input
              className="input"
              placeholder="e.g. PULSE-8A2K"
              value={roomCodeInput}
              onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
            />
            <button type="submit" className="btn btn-primary" disabled={busy || !roomCodeInput.trim()}>
              Join
            </button>
          </form>
        </section>
      </div>

      <section className="card" style={{ marginTop: 20 }}>
        <StunTurnProbePanel
          result={stunTurnProbe}
          hasTurnConfigured={iceConfig.hasTurnRelay}
          onRunProbe={handleRunStunTurnProbe}
          title="Cross-Network STUN / TURN Latency & Packet Loss Gauge"
        />
      </section>

      <section className="card" style={{ marginTop: 20 }}>
        <h3 style={{ marginBottom: 14 }}>Recent Call Sessions</h3>
        {sessions.length === 0 ? (
          <div style={{ color: "var(--text-secondary)", fontSize: "0.9rem" }}>
            No call sessions recorded yet.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {sessions.map((s) => {
              const peerId = (s.participantIds || []).find((id) => id !== uid) || s.hostId;
              const peerProfile = creatorsById.get(peerId) || creatorsById.get(s.hostId) || null;
              const isIncomingRinging = s.status === "ringing" && s.hostId !== uid;
              const peerName =
                peerProfile?.displayName ||
                (s.hostId !== uid
                  ? s.hostName
                  : s.participantNames?.find((n) => n && n !== s.hostName)) ||
                s.hostName ||
                "PulseCast Peer";
              const peerOnline = peerProfile
                ? resolveIsUserOnline(peerProfile.isOnline, peerProfile.lastActiveAt, peerProfile.updatedAt)
                : s.status !== "ended";

              return (
                <div
                  key={s.id}
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "12px 14px",
                    borderRadius: 14,
                    background: isIncomingRinging ? "rgba(16, 185, 129, 0.1)" : "var(--bg-elevated)",
                    border: isIncomingRinging
                      ? "1px solid rgba(16, 185, 129, 0.45)"
                      : "1px solid var(--border-subtle)"
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <UserAvatar
                      displayName={peerName}
                      photoUrl={peerProfile?.photoUrl}
                      avatarBase64={peerProfile?.avatarBase64}
                      isOnline={peerOnline}
                      isGroup={s.callType === "group"}
                      size={42}
                      onClick={peerProfile ? () => onOpenCreatorProfile(peerProfile) : undefined}
                    />
                    <div>
                      <div style={{ fontWeight: 700 }}>
                        {peerName} · {(s.callType || "video").toUpperCase()}
                      </div>
                      <div style={{ fontSize: "0.82rem", color: "var(--text-secondary)", marginTop: 2 }}>
                        {s.roomCode} · Duration: {formatDuration(s.durationSec ?? 0)}
                      </div>
                    </div>
                  </div>

                  {isIncomingRinging ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => onDeclineCall(s)}
                      >
                        <PhoneOff size={14} />
                        Decline
                      </button>
                      <button
                        type="button"
                        className="btn btn-answer btn-sm"
                        onClick={() => handleAnswerCallClick(s)}
                      >
                        <Check size={14} />
                        Answer
                      </button>
                    </div>
                  ) : s.status !== "ended" ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => handleAnswerCallClick(s)}
                    >
                      Join
                    </button>
                  ) : (
                    <span className="badge amber">{s.status}</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
