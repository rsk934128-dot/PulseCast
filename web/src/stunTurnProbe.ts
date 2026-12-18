import {
  classifyNetworkQuality,
  extractDiagnosticsFromStats,
  type IceRouteType,
  type NetworkQualityTier,
  type RtcStatLike
} from "./callDiagnostics.ts";

export type ProbePhase =
  | "idle"
  | "gathering_ice"
  | "probing_packets"
  | "completed"
  | "failed";

export interface StunTurnProbeResult {
  phase: ProbePhase;
  statusMessage: string;
  stunReachable: boolean;
  turnReachable: boolean;
  stunGatherMs: number | null;
  turnGatherMs: number | null;
  candidateTypes: string[];
  probesSent: number;
  probesTotal: number;
  probesReceived: number;
  avgRttMs: number | null;
  minRttMs: number | null;
  maxRttMs: number | null;
  jitterMs: number | null;
  packetLossPct: number | null;
  verifiedRoute: IceRouteType;
  qualityTier: NetworkQualityTier;
  hasTurnConfigured: boolean;
  diagnosisSummary: string;
}

export const DEFAULT_STUN_TURN_PROBE_COUNT = 16;

export function createIdleStunTurnProbeResult(
  hasTurnConfigured = false
): StunTurnProbeResult {
  return {
    phase: "idle",
    statusMessage: "Run a live STUN/TURN probe to test cross-network latency & packet loss.",
    stunReachable: false,
    turnReachable: false,
    stunGatherMs: null,
    turnGatherMs: null,
    candidateTypes: [],
    probesSent: 0,
    probesTotal: DEFAULT_STUN_TURN_PROBE_COUNT,
    probesReceived: 0,
    avgRttMs: null,
    minRttMs: null,
    maxRttMs: null,
    jitterMs: null,
    packetLossPct: null,
    verifiedRoute: "unknown",
    qualityTier: "connecting",
    hasTurnConfigured,
    diagnosisSummary: ""
  };
}

export function parseIceCandidateTypeFromSdp(sdp?: string | null): string | null {
  if (!sdp) return null;
  const match = sdp.match(/\btyp\s+(host|srflx|prflx|relay)\b/i);
  return match ? match[1].toLowerCase() : null;
}

export function summarizeStunTurnProbe(options: {
  phase: ProbePhase;
  rttsMs: number[];
  probesSent: number;
  probesTotal?: number;
  candidateTypes: string[];
  stunGatherMs: number | null;
  turnGatherMs: number | null;
  hasTurnConfigured: boolean;
  fallbackStatsRttMs?: number | null;
}): StunTurnProbeResult {
  const probesTotal = options.probesTotal ?? DEFAULT_STUN_TURN_PROBE_COUNT;
  const uniqueTypes = Array.from(new Set(options.candidateTypes.map((t) => t.toLowerCase())));
  const stunReachable = uniqueTypes.includes("srflx") || uniqueTypes.includes("prflx");
  const turnReachable = uniqueTypes.includes("relay");

  const effectiveSamples =
    options.rttsMs.length > 0
      ? options.rttsMs
      : typeof options.fallbackStatsRttMs === "number" && options.fallbackStatsRttMs >= 0
      ? [options.fallbackStatsRttMs]
      : [];

  const avgRttMs =
    effectiveSamples.length > 0
      ? Math.round(
          effectiveSamples.reduce((acc, v) => acc + v, 0) / effectiveSamples.length
        )
      : null;
  const minRttMs = effectiveSamples.length > 0 ? Math.min(...effectiveSamples) : null;
  const maxRttMs = effectiveSamples.length > 0 ? Math.max(...effectiveSamples) : null;

  let jitterMs: number | null = null;
  if (effectiveSamples.length >= 2) {
    let deltaSum = 0;
    for (let i = 1; i < effectiveSamples.length; i++) {
      deltaSum += Math.abs(effectiveSamples[i] - effectiveSamples[i - 1]);
    }
    jitterMs = Math.round(deltaSum / (effectiveSamples.length - 1));
  } else if (effectiveSamples.length === 1) {
    jitterMs = 0;
  }

  const receivedCount = options.rttsMs.length;
  let packetLossPct: number | null = null;
  if (
    options.probesSent > 0 &&
    (options.rttsMs.length > 0 || options.phase === "completed")
  ) {
    const lost = Math.max(0, options.probesSent - receivedCount);
    packetLossPct = Math.round((lost / options.probesSent) * 1000) / 10;
  } else if (
    typeof options.fallbackStatsRttMs === "number" &&
    options.phase === "completed"
  ) {
    packetLossPct = 0;
  }

  const verifiedRoute: IceRouteType = turnReachable
    ? "turn_relay"
    : stunReachable
    ? "stun_nat"
    : uniqueTypes.includes("host")
    ? "direct"
    : "unknown";

  const qualityTier: NetworkQualityTier =
    options.phase === "failed"
      ? "poor"
      : options.phase === "completed"
      ? classifyNetworkQuality(
          "connected",
          avgRttMs ?? options.turnGatherMs ?? options.stunGatherMs,
          packetLossPct
        )
      : "connecting";

  let diagnosisSummary = "";
  if (options.phase === "gathering_ice") {
    diagnosisSummary = "Discovering STUN & TURN ICE candidates across network interfaces…";
  } else if (options.phase === "probing_packets") {
    diagnosisSummary = `Measuring live round-trip latency & packet loss (${options.probesSent}/${probesTotal})…`;
  } else if (options.phase === "failed") {
    diagnosisSummary =
      "ICE probe timed out before reaching relay/STUN servers. Check internet connectivity or firewall rules.";
  } else if (options.phase === "completed") {
    if (
      options.hasTurnConfigured &&
      turnReachable &&
      (packetLossPct ?? 0) < 2.0 &&
      (avgRttMs ?? 0) <= 220
    ) {
      diagnosisSummary =
        "TURN relay & STUN verified. Ready for mobile ↔ desktop cross-network calls with low latency.";
    } else if (options.hasTurnConfigured && turnReachable) {
      diagnosisSummary = `TURN relay reachable, but elevated loss (${packetLossPct ?? 0}%) or latency (${avgRttMs ?? 0} ms) detected on this path.`;
    } else if (options.hasTurnConfigured && !turnReachable && stunReachable) {
      diagnosisSummary =
        "STUN responded, but configured TURN server returned no relay candidate. Verify TURN credentials & TCP/TLS ports.";
    } else if (!options.hasTurnConfigured && stunReachable) {
      diagnosisSummary =
        "STUN reachable, but no TURN relay configured — calls across 4G/5G CGNAT or strict Wi-Fi may fail without TURN.";
    } else {
      diagnosisSummary =
        "Neither STUN nor TURN candidates could be gathered. Network may block WebRTC UDP/TCP traffic.";
    }
  }

  return {
    phase: options.phase,
    statusMessage:
      diagnosisSummary ||
      "Run a live STUN/TURN probe to test cross-network latency & packet loss.",
    stunReachable,
    turnReachable,
    stunGatherMs: options.stunGatherMs,
    turnGatherMs: options.turnGatherMs,
    candidateTypes: uniqueTypes,
    probesSent: options.probesSent,
    probesTotal,
    probesReceived: receivedCount,
    avgRttMs,
    minRttMs,
    maxRttMs,
    jitterMs,
    packetLossPct,
    verifiedRoute,
    qualityTier,
    hasTurnConfigured: options.hasTurnConfigured,
    diagnosisSummary
  };
}

export async function runLiveStunTurnProbe(options: {
  iceServers: RTCIceServer[];
  hasTurnConfigured: boolean;
  onUpdate: (result: StunTurnProbeResult) => void;
  signal?: AbortSignal;
}): Promise<StunTurnProbeResult> {
  if (typeof RTCPeerConnection === "undefined") {
    const unsupported: StunTurnProbeResult = {
      ...createIdleStunTurnProbeResult(options.hasTurnConfigured),
      phase: "failed",
      qualityTier: "poor",
      statusMessage: "WebRTC RTCPeerConnection is unavailable in this browser.",
      diagnosisSummary: "WebRTC diagnostics require a WebRTC-capable browser."
    };
    options.onUpdate(unsupported);
    return unsupported;
  }

  const startMs = performance.now();
  const candidateTypes = new Set<string>();
  const cands1: RTCIceCandidate[] = [];
  const cands2: RTCIceCandidate[] = [];
  const rttsMs: number[] = [];
  const sentNs = new Map<number, number>();
  let stunGatherMs: number | null = null;
  let turnGatherMs: number | null = null;
  let probesSent = 0;

  let pc1: RTCPeerConnection | null = null;
  let pc2: RTCPeerConnection | null = null;
  let dc1: RTCDataChannel | null = null;

  const publish = (phase: ProbePhase, fallbackStatsRttMs?: number | null) => {
    const next = summarizeStunTurnProbe({
      phase,
      rttsMs: [...rttsMs],
      probesSent,
      probesTotal: DEFAULT_STUN_TURN_PROBE_COUNT,
      candidateTypes: Array.from(candidateTypes),
      stunGatherMs,
      turnGatherMs,
      hasTurnConfigured: options.hasTurnConfigured,
      fallbackStatsRttMs
    });
    options.onUpdate(next);
    return next;
  };

  try {
    publish("gathering_ice");

    pc1 = new RTCPeerConnection({
      iceServers: options.iceServers,
      iceCandidatePoolSize: 2,
      iceTransportPolicy: "all"
    });
    pc2 = new RTCPeerConnection({
      iceServers: options.iceServers,
      iceCandidatePoolSize: 2,
      iceTransportPolicy: options.hasTurnConfigured ? "relay" : "all"
    });

    const gatheringDone = new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 3500);
      pc1!.onicegatheringstatechange = () => {
        if (pc1?.iceGatheringState === "complete") {
          window.clearTimeout(timeout);
          resolve();
        }
      };
    });

    pc1.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      cands1.push(ev.candidate);
      const cType =
        ev.candidate.type || parseIceCandidateTypeFromSdp(ev.candidate.candidate);
      const elapsed = Math.max(1, Math.round(performance.now() - startMs));
      if (cType) {
        candidateTypes.add(cType);
        if ((cType === "srflx" || cType === "prflx") && stunGatherMs === null) {
          stunGatherMs = elapsed;
        }
        if (cType === "relay" && turnGatherMs === null) {
          turnGatherMs = elapsed;
        }
        publish("gathering_ice");
      }
    };

    pc2.onicecandidate = (ev) => {
      if (ev.candidate) cands2.push(ev.candidate);
    };

    pc2.ondatachannel = (ev) => {
      const ch = ev.channel;
      ch.onmessage = (msgEv) => {
        if (typeof msgEv.data === "string" && msgEv.data.startsWith("PING:")) {
          try {
            ch.send("PONG:" + msgEv.data.slice(5));
          } catch {
            // Ignore closed channel
          }
        }
      };
    };

    dc1 = pc1.createDataChannel("pulsecast_probe", {
      ordered: false,
      maxRetransmits: 0
    });

    const dcOpen = new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 3000);
      dc1!.onopen = () => {
        window.clearTimeout(timeout);
        resolve();
      };
    });

    dc1.onmessage = (msgEv) => {
      if (typeof msgEv.data === "string" && msgEv.data.startsWith("PONG:")) {
        const seq = Number(msgEv.data.slice(5));
        const started = sentNs.get(seq);
        if (typeof started === "number") {
          sentNs.delete(seq);
          const rtt = Math.max(1, Math.round(performance.now() - started));
          rttsMs.push(rtt);
        }
      }
    };

    const offer = await pc1.createOffer();
    await pc1.setLocalDescription(offer);
    await pc2.setRemoteDescription(offer);
    const answer = await pc2.createAnswer();
    await pc2.setLocalDescription(answer);
    await pc1.setRemoteDescription(answer);

    await gatheringDone;
    if (options.signal?.aborted) {
      return publish("failed");
    }

    const useRelayOnly = candidateTypes.has("relay");
    for (const c of cands1) {
      const cType = c.type || parseIceCandidateTypeFromSdp(c.candidate);
      if (!useRelayOnly || cType === "relay") {
        await pc2.addIceCandidate(c).catch(() => {});
      }
    }
    for (const c of cands2) {
      const cType = c.type || parseIceCandidateTypeFromSdp(c.candidate);
      if (!useRelayOnly || cType === "relay") {
        await pc1.addIceCandidate(c).catch(() => {});
      }
    }

    await dcOpen;
    if (options.signal?.aborted) {
      return publish("failed");
    }

    if (dc1.readyState === "open") {
      for (let seq = 1; seq <= DEFAULT_STUN_TURN_PROBE_COUNT; seq++) {
        if (options.signal?.aborted) break;
        sentNs.set(seq, performance.now());
        probesSent = seq;
        try {
          dc1.send(`PING:${seq}`);
        } catch {
          // Recorded as lost if channel drops mid-probe
        }
        publish("probing_packets");
        await new Promise((r) => window.setTimeout(r, 70));
      }
      await new Promise((r) => window.setTimeout(r, 450));
    }

    let fallbackRttMs: number | null = null;
    try {
      const report = await pc1.getStats();
      const statsRecords: RtcStatLike[] = [];
      report.forEach((s) => statsRecords.push(s as unknown as RtcStatLike));
      const extracted = extractDiagnosticsFromStats(statsRecords, {
        rtcStatus: "connected",
        iceConnectionState: pc1.iceConnectionState || "connected",
        hasTurnConfigured: options.hasTurnConfigured,
        previousSample: null
      });
      fallbackRttMs = extracted.diagnostics.rttMs;
    } catch {
      // Ignore stats error
    }

    const phase: ProbePhase =
      rttsMs.length > 0 || candidateTypes.has("srflx") || candidateTypes.has("relay")
        ? "completed"
        : "failed";
    return publish(phase, fallbackRttMs);
  } catch (err) {
    const failed = summarizeStunTurnProbe({
      phase: "failed",
      rttsMs,
      probesSent,
      candidateTypes: Array.from(candidateTypes),
      stunGatherMs,
      turnGatherMs,
      hasTurnConfigured: options.hasTurnConfigured
    });
    const message =
      err instanceof Error && err.message ? err.message : failed.statusMessage;
    const withMsg = { ...failed, statusMessage: message, diagnosisSummary: message };
    options.onUpdate(withMsg);
    return withMsg;
  } finally {
    try {
      dc1?.close();
    } catch {
      // Ignore
    }
    try {
      pc1?.close();
    } catch {
      // Ignore
    }
    try {
      pc2?.close();
    } catch {
      // Ignore
    }
  }
}
