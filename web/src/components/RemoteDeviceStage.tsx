import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Maximize2,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  ShieldAlert,
  Video,
  VideoOff,
  Volume2
} from "lucide-react";
import {
  adminEndRemoteDeviceSession,
  adminUpdateRemoteDeviceControls,
  observeRemoteDeviceSignals,
  observeRemoteSession,
  respondToRemoteDeviceSession,
  sendRemoteDeviceSignal,
  targetStopRemoteDeviceSession
} from "../repository";
import { buildIceConfiguration } from "../webrtcConfig";
import type { PublicAppConfig, RemoteDeviceSession, RemoteDeviceSignal } from "../types";

interface AdminRemoteMonitorCardProps {
  sessionId: string;
  adminUserId: string;
  publicAppConfig?: PublicAppConfig | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function AdminRemoteMonitorCard({
  sessionId,
  adminUserId,
  publicAppConfig,
  onClose,
  onNotify
}: AdminRemoteMonitorCardProps) {
  const [session, setSession] = useState<RemoteDeviceSession | null>(null);
  const [signals, setSignals] = useState<RemoteDeviceSignal[]>([]);
  const [rtcState, setRtcState] = useState<string>("waiting");
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [updatingControl, setUpdatingControl] = useState(false);

  const remoteStageRef = useRef<HTMLDivElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const processedSignalIdsRef = useRef<Set<string>>(new Set());
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const signalChainRef = useRef<Promise<void>>(Promise.resolve());
  const offerSentRef = useRef(false);

  useEffect(() => {
    const unsubSession = observeRemoteSession(sessionId, (next) => {
      setSession(next);
      if (next && next.status === "ended") {
        onNotify(`Remote session ${next.sessionId} ended.`);
      }
    });
    const unsubSignals = observeRemoteDeviceSignals(sessionId, "admin", setSignals);
    return () => {
      unsubSession();
      unsubSignals();
    };
  }, [sessionId]);

  useEffect(() => {
    const isLive = session?.status === "active" && session?.consentGranted === true;
    if (!isLive) {
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
      if (remoteStreamRef.current) {
        remoteStreamRef.current.getTracks().forEach((t) => t.stop());
        remoteStreamRef.current = null;
      }
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
      if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
      processedSignalIdsRef.current.clear();
      pendingCandidatesRef.current = [];
      offerSentRef.current = false;
      setHasRemoteVideo(false);
      setAudioBlocked(false);
      setRtcState("waiting");
      return;
    }

    if (pcRef.current) return;

    const pc = new RTCPeerConnection(buildIceConfiguration(publicAppConfig).rtcConfig);
    pcRef.current = pc;
    const remoteStream = new MediaStream();
    remoteStreamRef.current = remoteStream;
    setRtcState("connecting");

    pc.addTransceiver("video", { direction: "recvonly" });
    pc.addTransceiver("audio", { direction: "recvonly" });

    pc.ontrack = (event) => {
      const incomingTrack = event.track;
      if (!remoteStream.getTracks().some((t) => t.id === incomingTrack.id)) {
        remoteStream.addTrack(incomingTrack);
      }
      if (incomingTrack.kind === "video") {
        setHasRemoteVideo(true);
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = new MediaStream(remoteStream.getVideoTracks());
          void remoteVideoRef.current.play().catch(() => {});
        }
      }
      if (incomingTrack.kind === "audio" && remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = new MediaStream(remoteStream.getAudioTracks());
        remoteAudioRef.current.muted = false;
        remoteAudioRef.current
          .play()
          .then(() => setAudioBlocked(false))
          .catch(() => setAudioBlocked(true));
      }
    };

    pc.onicecandidate = (event) => {
      if (!event.candidate || !event.candidate.candidate) return;
      void sendRemoteDeviceSignal({
        sessionId,
        senderId: adminUserId,
        senderRole: "admin",
        recipientRole: "device",
        type: "candidate",
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid ?? null,
        sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0
      }).catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      setRtcState(pc.connectionState || "connecting");
    };

    if (!offerSentRef.current) {
      offerSentRef.current = true;
      void (async () => {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await sendRemoteDeviceSignal({
            sessionId,
            senderId: adminUserId,
            senderRole: "admin",
            recipientRole: "device",
            type: "offer",
            sdp: offer.sdp || ""
          });
        } catch (err) {
          onNotify(err instanceof Error ? err.message : "Failed to negotiate remote stream.");
        }
      })();
    }

    return () => {
      pc.close();
      pcRef.current = null;
      remoteStream.getTracks().forEach((t) => t.stop());
      remoteStreamRef.current = null;
    };
  }, [session?.status, session?.consentGranted, sessionId, adminUserId]);

  useEffect(() => {
    const pc = pcRef.current;
    if (!pc || signals.length === 0) return;

    for (const sig of signals) {
      if (processedSignalIdsRef.current.has(sig.id)) continue;
      processedSignalIdsRef.current.add(sig.id);

      signalChainRef.current = signalChainRef.current.then(async () => {
        const activePc = pcRef.current;
        if (!activePc || activePc.signalingState === "closed") return;
        try {
          if (sig.type === "answer" && sig.sdp) {
            if (activePc.signalingState === "have-local-offer") {
              await activePc.setRemoteDescription({ type: "answer", sdp: sig.sdp });
              const queued = pendingCandidatesRef.current.splice(0);
              for (const cand of queued) {
                await activePc.addIceCandidate(cand).catch(() => {});
              }
            }
          } else if (sig.type === "candidate" && sig.candidate) {
            const init: RTCIceCandidateInit = {
              candidate: sig.candidate,
              sdpMid: sig.sdpMid ?? undefined,
              sdpMLineIndex: sig.sdpMLineIndex ?? 0
            };
            if (activePc.remoteDescription) {
              await activePc.addIceCandidate(init).catch(() => {});
            } else {
              pendingCandidatesRef.current.push(init);
            }
          }
        } catch {
          // Ignore stale signal
        }
      });
    }
  }, [signals]);

  const handleControlUpdate = async (patch: {
    cameraEnabled?: boolean;
    micEnabled?: boolean;
    cameraFacing?: "front" | "back";
  }) => {
    if (!session || updatingControl) return;
    setUpdatingControl(true);
    try {
      await adminUpdateRemoteDeviceControls(session.sessionId, {
        cameraEnabled: patch.cameraEnabled ?? session.cameraEnabled,
        micEnabled: patch.micEnabled ?? session.micEnabled,
        cameraFacing:
          patch.cameraFacing ?? (session.cameraFacing === "back" ? "back" : "front")
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to update remote device controls.");
    } finally {
      setUpdatingControl(false);
    }
  };

  const handleEnd = async () => {
    try {
      if (session && session.status !== "ended") {
        await adminEndRemoteDeviceSession(session.sessionId);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to close session.");
    } finally {
      onClose();
    }
  };

  if (!session) {
    return (
      <section className="card" style={{ marginBottom: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ color: "var(--text-secondary)" }}>Connecting remote session {sessionId}...</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </section>
    );
  }

  const nextFacing: "front" | "back" = session.cameraFacing === "back" ? "front" : "back";

  return (
    <section className="card remote-monitor-stage" style={{ marginBottom: 20 }}>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          marginBottom: 14
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span
              className={`badge ${
                session.status === "active"
                  ? "green"
                  : session.status === "declined" || session.status === "ended"
                    ? "red"
                    : "amber"
              }`}
            >
              {session.status === "active" && <span className="remote-live-dot" />}
              {session.status.replace("_", " ").toUpperCase()}
            </span>
            <h3 style={{ margin: 0 }}>{session.targetDeviceName || "Remote Device"}</h3>
          </div>
          <div style={{ fontSize: "0.8rem", color: "var(--text-secondary)", marginTop: 4 }}>
            Session {session.sessionId} · WebRTC: {rtcState}
          </div>
        </div>

        <button type="button" className="btn btn-danger btn-sm" onClick={handleEnd}>
          <PhoneOff size={15} />
          {session.status === "ended" || session.status === "declined" ? "Close" : "End Session"}
        </button>
      </div>

      {session.status === "pending_approval" && (
        <div
          style={{
            padding: "18px 16px",
            borderRadius: 14,
            background: "var(--bg-elevated)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-secondary)",
            fontSize: "0.9rem"
          }}
        >
          Waiting for the holder of <strong>{session.targetDeviceName}</strong> to tap{" "}
          <strong>Allow Camera &amp; Mic</strong>. Devices never transmit silently without consent.
        </div>
      )}

      {session.status === "declined" && (
        <div
          style={{
            padding: "16px",
            borderRadius: 14,
            background: "rgba(239, 68, 68, 0.12)",
            border: "1px solid rgba(239, 68, 68, 0.3)",
            color: "#fca5a5"
          }}
        >
          The device holder declined the remote camera and microphone request.
        </div>
      )}

      {session.status === "ended" && (
        <div
          style={{
            padding: "16px",
            borderRadius: 14,
            background: "var(--bg-elevated)",
            color: "var(--text-secondary)"
          }}
        >
          Remote session ended.
        </div>
      )}

      {session.status === "active" && session.consentGranted && (
        <>
          <div ref={remoteStageRef} className="remote-video-stage">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              muted
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                display: session.cameraEnabled && hasRemoteVideo ? "block" : "none"
              }}
            />
            <audio ref={remoteAudioRef} autoPlay playsInline />

            {(!session.cameraEnabled || !hasRemoteVideo) && (
              <div className="remote-video-placeholder">
                {session.cameraEnabled ? <Video size={34} /> : <VideoOff size={34} />}
                <span style={{ marginTop: 8, fontSize: "0.88rem" }}>
                  {!session.cameraEnabled
                    ? "Remote camera paused by Admin"
                    : rtcState === "connected"
                      ? "Audio connected · Waiting for remote video track..."
                      : "Connecting to remote camera stream..."}
                </span>
              </div>
            )}

            <span className="remote-live-badge">
              LIVE · {(session.cameraFacing || "front").toUpperCase()} CAM
            </span>

            {session.cameraEnabled && hasRemoteVideo && (
              <div className="call-stage-toolbar">
                <button
                  type="button"
                  className="call-stage-tool-btn"
                  onClick={() => {
                    const el = remoteStageRef.current;
                    if (!el) return;
                    if (document.fullscreenElement === el) {
                      void document.exitFullscreen().catch(() => {});
                    } else if (typeof el.requestFullscreen === "function") {
                      void el.requestFullscreen().catch(() => {});
                    }
                  }}
                >
                  <Maximize2 size={14} />
                  Fullscreen
                </button>
              </div>
            )}
          </div>

          {audioBlocked && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ marginTop: 10 }}
              onClick={() => {
                if (remoteAudioRef.current) {
                  remoteAudioRef.current.muted = false;
                  void remoteAudioRef.current
                    .play()
                    .then(() => setAudioBlocked(false))
                    .catch(() => {});
                }
              }}
            >
              <Volume2 size={15} />
              Tap to Enable Remote Audio
            </button>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={updatingControl}
              onClick={() => void handleControlUpdate({ cameraFacing: nextFacing })}
            >
              <RefreshCw size={15} />
              {nextFacing === "back" ? "Switch to Back Cam" : "Switch to Front Cam"}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={updatingControl}
              onClick={() => void handleControlUpdate({ micEnabled: !session.micEnabled })}
            >
              {session.micEnabled ? <Mic size={15} /> : <MicOff size={15} />}
              {session.micEnabled ? "Mute Remote Mic" : "Unmute Remote Mic"}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={updatingControl}
              onClick={() => void handleControlUpdate({ cameraEnabled: !session.cameraEnabled })}
            >
              {session.cameraEnabled ? <Camera size={15} /> : <VideoOff size={15} />}
              {session.cameraEnabled ? "Pause Remote Cam" : "Resume Remote Cam"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

interface TargetRemoteConsentModalProps {
  session: RemoteDeviceSession;
  userId: string;
  publicAppConfig?: PublicAppConfig | null;
  onNotify: (msg: string) => void;
}

export function TargetRemoteConsentModal({
  session,
  userId,
  publicAppConfig,
  onNotify
}: TargetRemoteConsentModalProps) {
  const [signals, setSignals] = useState<RemoteDeviceSignal[]>([]);
  const [submittingConsent, setSubmittingConsent] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [peerReadyTick, setPeerReadyTick] = useState(0);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const processedSignalIdsRef = useRef<Set<string>>(new Set());
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const signalChainRef = useRef<Promise<void>>(Promise.resolve());
  const currentFacingRef = useRef<"front" | "back">("front");
  const currentVideoDeviceIdRef = useRef<string | null>(null);

  const stopLocalMedia = () => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    currentVideoDeviceIdRef.current = null;
  };

  useEffect(() => {
    if (session.status !== "active" || !session.consentGranted) {
      setSignals([]);
      return;
    }
    const unsub = observeRemoteDeviceSignals(session.sessionId, "device", setSignals);
    return () => unsub();
  }, [session.sessionId, session.status, session.consentGranted]);

  const acquireCameraTrack = async (facing: "front" | "back"): Promise<MediaStreamTrack | null> => {
    if (!navigator.mediaDevices?.getUserMedia) return null;
    const exactMode = facing === "back" ? "environment" : "user";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: exactMode } },
        audio: false
      });
      const track = stream.getVideoTracks()[0] || null;
      if (track) {
        currentVideoDeviceIdRef.current = track.getSettings().deviceId || null;
      }
      return track;
    } catch {
      // Fallback on multi-camera laptops / browsers where facingMode exact isn't supported
      try {
        const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
          (d) => d.kind === "videoinput"
        );
        const alternate = devices.find((d) => d.deviceId !== currentVideoDeviceIdRef.current);
        const stream = await navigator.mediaDevices.getUserMedia({
          video: alternate
            ? { deviceId: { exact: alternate.deviceId } }
            : { facingMode: { ideal: exactMode } },
          audio: false
        });
        const track = stream.getVideoTracks()[0] || null;
        if (track) {
          currentVideoDeviceIdRef.current = track.getSettings().deviceId || null;
        }
        return track;
      } catch {
        return null;
      }
    }
  };

  useEffect(() => {
    const isLive = session.status === "active" && session.consentGranted === true;
    if (!isLive) {
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
      stopLocalMedia();
      processedSignalIdsRef.current.clear();
      pendingCandidatesRef.current = [];
      return;
    }

    let cancelled = false;
    const startPeer = async () => {
      let stream = localStreamRef.current;
      if (!stream) {
        try {
          if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Camera & mic require HTTPS in this browser.");
          }
          const facingMode = session.cameraFacing === "back" ? "environment" : "user";
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: { facingMode: { ideal: facingMode } }
          });
        } catch (err) {
          if (!cancelled) {
            setPermissionError(
              err instanceof Error ? err.message : "Camera/mic permission was denied."
            );
          }
          return;
        }
      }

      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      localStreamRef.current = stream;
      currentFacingRef.current = session.cameraFacing === "back" ? "back" : "front";
      currentVideoDeviceIdRef.current = stream.getVideoTracks()[0]?.getSettings().deviceId || null;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = session.micEnabled;
      });
      stream.getVideoTracks().forEach((t) => {
        t.enabled = session.cameraEnabled;
      });
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
        void localVideoRef.current.play().catch(() => {});
      }

      const pc = new RTCPeerConnection(buildIceConfiguration(publicAppConfig).rtcConfig);
      pcRef.current = pc;
      stream.getTracks().forEach((track) => pc.addTrack(track, stream!));

      pc.onicecandidate = (event) => {
        if (!event.candidate || !event.candidate.candidate) return;
        void sendRemoteDeviceSignal({
          sessionId: session.sessionId,
          senderId: userId,
          senderRole: "device",
          recipientRole: "admin",
          type: "candidate",
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid ?? null,
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0
        }).catch(() => {});
      };
      setPeerReadyTick((n) => n + 1);
    };

    void startPeer();
    return () => {
      cancelled = true;
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
      stopLocalMedia();
    };
  }, [session.sessionId, session.status, session.consentGranted, userId]);

  useEffect(() => {
    const stream = localStreamRef.current;
    if (!stream || session.status !== "active") return;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = session.micEnabled;
    });
    stream.getVideoTracks().forEach((t) => {
      t.enabled = session.cameraEnabled;
    });
  }, [session.status, session.micEnabled, session.cameraEnabled]);

  useEffect(() => {
    const desiredFacing: "front" | "back" = session.cameraFacing === "back" ? "back" : "front";
    if (
      session.status !== "active" ||
      !session.consentGranted ||
      desiredFacing === currentFacingRef.current ||
      !localStreamRef.current
    ) {
      return;
    }

    currentFacingRef.current = desiredFacing;
    void (async () => {
      const nextTrack = await acquireCameraTrack(desiredFacing);
      const stream = localStreamRef.current;
      const pc = pcRef.current;
      if (!nextTrack || !stream || !pc) {
        nextTrack?.stop();
        return;
      }
      nextTrack.enabled = session.cameraEnabled;
      const oldTracks = stream.getVideoTracks();
      const videoSender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (videoSender) {
        await videoSender.replaceTrack(nextTrack).catch(() => {});
      }
      oldTracks.forEach((old) => {
        stream.removeTrack(old);
        old.stop();
      });
      stream.addTrack(nextTrack);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }
    })();
  }, [session.status, session.consentGranted, session.cameraFacing, session.cameraEnabled]);

  useEffect(() => {
    const pc = pcRef.current;
    if (!pc || signals.length === 0) return;

    for (const sig of signals) {
      if (processedSignalIdsRef.current.has(sig.id)) continue;
      processedSignalIdsRef.current.add(sig.id);

      signalChainRef.current = signalChainRef.current.then(async () => {
        const activePc = pcRef.current;
        if (!activePc || activePc.signalingState === "closed") return;
        try {
          if (sig.type === "offer" && sig.sdp) {
            await activePc.setRemoteDescription({ type: "offer", sdp: sig.sdp });
            const answer = await activePc.createAnswer();
            await activePc.setLocalDescription(answer);
            await sendRemoteDeviceSignal({
              sessionId: session.sessionId,
              senderId: userId,
              senderRole: "device",
              recipientRole: "admin",
              type: "answer",
              sdp: answer.sdp || ""
            });
            const queued = pendingCandidatesRef.current.splice(0);
            for (const cand of queued) {
              await activePc.addIceCandidate(cand).catch(() => {});
            }
          } else if (sig.type === "candidate" && sig.candidate) {
            const init: RTCIceCandidateInit = {
              candidate: sig.candidate,
              sdpMid: sig.sdpMid ?? undefined,
              sdpMLineIndex: sig.sdpMLineIndex ?? 0
            };
            if (activePc.remoteDescription) {
              await activePc.addIceCandidate(init).catch(() => {});
            } else {
              pendingCandidatesRef.current.push(init);
            }
          }
        } catch {
          // Ignore stale signal
        }
      });
    }
  }, [signals, peerReadyTick, session.sessionId, userId]);

  const handleApprove = async () => {
    setPermissionError(null);
    setSubmittingConsent(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera & microphone permissions require HTTPS in this browser.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: { facingMode: { ideal: "user" } }
      });
      localStreamRef.current = stream;
      currentVideoDeviceIdRef.current = stream.getVideoTracks()[0]?.getSettings().deviceId || null;
      await respondToRemoteDeviceSession(session.sessionId, true);
    } catch (err) {
      stopLocalMedia();
      setPermissionError(
        err instanceof Error
          ? err.message
          : "Camera and microphone permissions are required before allowing remote control."
      );
    } finally {
      setSubmittingConsent(false);
    }
  };

  const handleDecline = async () => {
    stopLocalMedia();
    try {
      await respondToRemoteDeviceSession(session.sessionId, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to decline request.");
    }
  };

  const handleStop = async () => {
    stopLocalMedia();
    try {
      await targetStopRemoteDeviceSession(session.sessionId);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to stop remote sharing.");
    }
  };

  if (session.status === "pending_approval") {
    return (
      <div className="modal-backdrop">
        <div className="modal-panel remote-consent-modal" style={{ maxWidth: 460 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
            <ShieldAlert size={22} style={{ color: "var(--accent-cyan)" }} />
            <h3 style={{ margin: 0 }}>Remote Camera &amp; Mic Request</h3>
          </div>
          <p style={{ color: "var(--text-secondary)", fontSize: "0.92rem", lineHeight: 1.55 }}>
            <strong>{session.adminName || "An administrator"}</strong> is requesting live camera
            and microphone access for this device (<strong>{session.targetDeviceName}</strong>).
            While active, a live sharing indicator will stay visible and you can stop at any time.
          </p>
          {permissionError && (
            <div
              style={{
                padding: "10px 12px",
                borderRadius: 10,
                background: "rgba(239, 68, 68, 0.14)",
                color: "#fca5a5",
                fontSize: "0.84rem",
                marginBottom: 12
              }}
            >
              {permissionError}
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 14 }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={submittingConsent}
              onClick={() => void handleDecline()}
            >
              Decline
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={submittingConsent}
              onClick={() => void handleApprove()}
            >
              {submittingConsent ? "Enabling..." : "Allow Camera & Mic"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (session.status === "active" && session.consentGranted) {
    return (
      <div className="modal-backdrop">
        <div className="modal-panel remote-consent-modal" style={{ maxWidth: 480 }}>
          <div style={{ marginBottom: 12 }}>
            <span className="badge red">
              <span className="remote-live-dot" />
              LIVE REMOTE STUDIO ACTIVE · {session.adminName || "Admin"}
            </span>
          </div>

          <div className="remote-video-stage" style={{ height: 220 }}>
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                transform: session.cameraFacing === "back" ? "none" : "scaleX(-1)",
                display: session.cameraEnabled ? "block" : "none"
              }}
            />
            {!session.cameraEnabled && (
              <div className="remote-video-placeholder">
                <VideoOff size={32} />
                <span style={{ marginTop: 8, fontSize: "0.86rem" }}>Camera paused by Admin</span>
              </div>
            )}
          </div>

          {permissionError && (
            <div style={{ color: "#fca5a5", fontSize: "0.84rem", marginTop: 8 }}>
              {permissionError}
            </div>
          )}

          <div style={{ fontSize: "0.85rem", color: "var(--text-secondary)", margin: "12px 0" }}>
            Camera: <strong>{(session.cameraFacing || "front").toUpperCase()}</strong> (
            {session.cameraEnabled ? "On" : "Off"}) · Mic:{" "}
            <strong>{session.micEnabled ? "On" : "Muted"}</strong>
          </div>

          <button
            type="button"
            className="btn btn-danger"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={() => void handleStop()}
          >
            <PhoneOff size={17} />
            Stop Camera &amp; Mic Sharing
          </button>
        </div>
      </div>
    );
  }

  return null;
}
