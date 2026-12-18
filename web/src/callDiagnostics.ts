export type NetworkQualityTier = "excellent" | "good" | "fair" | "poor" | "connecting";

export type IceRouteType = "direct" | "stun_nat" | "turn_relay" | "unknown";

export interface CallNetworkDiagnostics {
  qualityTier: NetworkQualityTier;
  routeType: IceRouteType;
  rttMs: number | null;
  packetLossPct: number | null;
  kbps: number | null;
  iceConnectionState: string;
  hasTurnConfigured: boolean;
  localCandidateType: string | null;
  remoteCandidateType: string | null;
}

export interface DiagnosticsBitrateSample {
  totalBytes: number;
  timestampMs: number;
}

export interface RtcStatLike {
  id: string;
  type: string;
  [key: string]: unknown;
}

export function classifyIceRouteType(
  localCandidateType?: string | null,
  remoteCandidateType?: string | null
): IceRouteType {
  const local = (localCandidateType || "").trim().toLowerCase();
  const remote = (remoteCandidateType || "").trim().toLowerCase();
  if (local === "relay" || remote === "relay") return "turn_relay";
  if (local === "srflx" || local === "prflx" || remote === "srflx" || remote === "prflx") {
    return "stun_nat";
  }
  if (local === "host" || remote === "host") return "direct";
  return "unknown";
}

export function classifyNetworkQuality(
  rtcStatus: string,
  rttMs: number | null,
  packetLossPct: number | null
): NetworkQualityTier {
  if (rtcStatus !== "connected") {
    return rtcStatus === "reconnecting" ? "poor" : "connecting";
  }
  const latency = rttMs ?? 80;
  const loss = packetLossPct ?? 0;
  if (latency <= 120 && loss < 1.5) return "excellent";
  if (latency <= 250 && loss < 4.0) return "good";
  if (latency <= 450 && loss < 8.0) return "fair";
  return "poor";
}

export function formatIceRouteLabel(routeType: IceRouteType): string {
  switch (routeType) {
    case "turn_relay":
      return "TURN Relay";
    case "stun_nat":
      return "NAT / STUN";
    case "direct":
      return "Direct P2P";
    default:
      return "Discovering Path";
  }
}

export function formatQualityLabel(tier: NetworkQualityTier): string {
  switch (tier) {
    case "excellent":
      return "Excellent";
    case "good":
      return "Good";
    case "fair":
      return "Fair";
    case "poor":
      return "Poor";
    default:
      return "Connecting";
  }
}

export function formatNetworkBadgeLabel(diag: CallNetworkDiagnostics): string {
  const route =
    diag.routeType === "turn_relay"
      ? "TURN"
      : diag.routeType === "stun_nat"
      ? "STUN"
      : diag.routeType === "direct"
      ? "Direct"
      : diag.hasTurnConfigured
      ? "ICE"
      : "STUN";
  if (diag.qualityTier === "connecting") {
    return `${route} · Connecting`;
  }
  if (diag.rttMs !== null) {
    return `${formatQualityLabel(diag.qualityTier)} · ${route} · ${diag.rttMs}ms`;
  }
  return `${formatQualityLabel(diag.qualityTier)} · ${route}`;
}

export function extractDiagnosticsFromStats(
  statsIterable: Iterable<RtcStatLike>,
  options: {
    rtcStatus: string;
    iceConnectionState: string;
    hasTurnConfigured: boolean;
    previousSample: DiagnosticsBitrateSample | null;
    nowMs?: number;
  }
): {
  diagnostics: CallNetworkDiagnostics;
  nextSample: DiagnosticsBitrateSample | null;
} {
  const records = Array.from(statsIterable);
  const byId = new Map<string, RtcStatLike>();
  for (const rec of records) {
    if (rec?.id) byId.set(rec.id, rec);
  }

  let selectedPair: RtcStatLike | undefined;
  const transportStat = records.find(
    (r) => r.type === "transport" && typeof r.selectedCandidatePairId === "string"
  );
  if (transportStat && typeof transportStat.selectedCandidatePairId === "string") {
    selectedPair = byId.get(transportStat.selectedCandidatePairId);
  }
  if (!selectedPair) {
    selectedPair = records.find(
      (r) =>
        r.type === "candidate-pair" &&
        (r.nominated === true || r.selected === true || r.state === "succeeded")
    );
  }

  const localCand =
    selectedPair && typeof selectedPair.localCandidateId === "string"
      ? byId.get(selectedPair.localCandidateId)
      : undefined;
  const remoteCand =
    selectedPair && typeof selectedPair.remoteCandidateId === "string"
      ? byId.get(selectedPair.remoteCandidateId)
      : undefined;

  const localCandidateType =
    typeof localCand?.candidateType === "string" ? localCand.candidateType : null;
  const remoteCandidateType =
    typeof remoteCand?.candidateType === "string" ? remoteCand.candidateType : null;
  const routeType = classifyIceRouteType(localCandidateType, remoteCandidateType);

  const rawRtt =
    selectedPair && typeof selectedPair.currentRoundTripTime === "number"
      ? selectedPair.currentRoundTripTime
      : null;
  const rttMs =
    rawRtt !== null && Number.isFinite(rawRtt) && rawRtt >= 0
      ? Math.round(rawRtt * 1000)
      : null;

  let packetsReceived = 0;
  let packetsLost = 0;
  let totalBytes = 0;

  for (const rec of records) {
    if (rec.type === "inbound-rtp") {
      if (typeof rec.packetsReceived === "number" && rec.packetsReceived > 0) {
        packetsReceived += rec.packetsReceived;
      }
      if (typeof rec.packetsLost === "number" && rec.packetsLost > 0) {
        packetsLost += rec.packetsLost;
      }
      if (typeof rec.bytesReceived === "number" && rec.bytesReceived > 0) {
        totalBytes += rec.bytesReceived;
      }
    } else if (rec.type === "outbound-rtp") {
      if (typeof rec.bytesSent === "number" && rec.bytesSent > 0) {
        totalBytes += rec.bytesSent;
      }
    }
  }

  const totalPackets = packetsReceived + packetsLost;
  const packetLossPct =
    totalPackets > 0 ? Math.round((packetsLost / totalPackets) * 1000) / 10 : null;

  const nowMs = options.nowMs ?? Date.now();
  let kbps: number | null = null;
  if (
    options.previousSample &&
    totalBytes >= options.previousSample.totalBytes
  ) {
    const deltaMs = Math.max(1, nowMs - options.previousSample.timestampMs);
    if (deltaMs >= 400) {
      const deltaBytes = totalBytes - options.previousSample.totalBytes;
      kbps = Math.max(0, Math.round((deltaBytes * 8) / deltaMs));
    }
  }

  const nextSample = totalBytes > 0 ? { totalBytes, timestampMs: nowMs } : options.previousSample;
  const qualityTier = classifyNetworkQuality(options.rtcStatus, rttMs, packetLossPct);

  return {
    diagnostics: {
      qualityTier,
      routeType,
      rttMs,
      packetLossPct,
      kbps,
      iceConnectionState: options.iceConnectionState,
      hasTurnConfigured: options.hasTurnConfigured,
      localCandidateType,
      remoteCandidateType
    },
    nextSample
  };
}
