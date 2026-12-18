import { Activity, CheckCircle2, Play, TriangleAlert } from "lucide-react";
import { formatQualityLabel } from "../callDiagnostics";
import type { StunTurnProbeResult } from "../stunTurnProbe";

export function latencyGaugeFraction(rttMs: number | null): number {
  if (rttMs === null) return 0;
  return Math.max(0.04, Math.min(1, rttMs / 500));
}

export function packetLossGaugeFraction(lossPct: number | null): number {
  if (lossPct === null) return 0;
  if (lossPct <= 0) return 0.03;
  return Math.max(0.04, Math.min(1, lossPct / 10));
}

function getLatencyColor(rttMs: number | null): string {
  if (rttMs === null) return "#94a3b8";
  if (rttMs <= 120) return "#34d399";
  if (rttMs <= 250) return "#fbbf24";
  return "#f87171";
}

function getLossColor(lossPct: number | null): string {
  if (lossPct === null) return "#94a3b8";
  if (lossPct < 1.5) return "#34d399";
  if (lossPct < 4.5) return "#fbbf24";
  return "#f87171";
}

interface DiagnosticArcGaugeProps {
  fraction: number;
  valueText: string;
  label: string;
  color: string;
  compact?: boolean;
}

export function DiagnosticArcGauge({
  fraction,
  valueText,
  label,
  color,
  compact = false
}: DiagnosticArcGaugeProps) {
  const width = compact ? 96 : 122;
  const height = compact ? 58 : 72;
  const strokeWidth = compact ? 7 : 9;
  const radius = width / 2 - strokeWidth;
  const cx = width / 2;
  const cy = height - 8;
  const arcLen = Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, fraction));
  const dashOffset = arcLen * (1 - clamped);
  const pathD = `M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        minWidth: width
      }}
    >
      <div style={{ position: "relative", width, height }}>
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${label}: ${valueText}`}
        >
          <path
            d={pathD}
            fill="none"
            stroke="rgba(148, 163, 184, 0.22)"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          {clamped > 0 && (
            <path
              d={pathD}
              fill="none"
              stroke={color}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={arcLen}
              strokeDashoffset={dashOffset}
              style={{ transition: "stroke-dashoffset 280ms ease, stroke 220ms ease" }}
            />
          )}
        </svg>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "center",
            paddingBottom: 6,
            fontWeight: 700,
            fontSize: compact ? "0.9rem" : "1.02rem",
            color: "var(--text-primary)",
            fontVariantNumeric: "tabular-nums"
          }}
        >
          {valueText}
        </div>
      </div>
      <div
        style={{
          fontSize: "0.72rem",
          color: "var(--text-secondary)",
          marginTop: 2,
          textAlign: "center"
        }}
      >
        {label}
      </div>
    </div>
  );
}

interface DualNetworkMetricGaugesProps {
  rttMs: number | null;
  packetLossPct: number | null;
  compact?: boolean;
}

export function DualNetworkMetricGauges({
  rttMs,
  packetLossPct,
  compact = false
}: DualNetworkMetricGaugesProps) {
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "space-evenly",
        alignItems: "center",
        gap: 14,
        padding: compact ? "4px 0" : "8px 0"
      }}
    >
      <DiagnosticArcGauge
        fraction={latencyGaugeFraction(rttMs)}
        valueText={rttMs !== null ? `${rttMs}ms` : "--"}
        label="Latency (0–500ms)"
        color={getLatencyColor(rttMs)}
        compact={compact}
      />
      <DiagnosticArcGauge
        fraction={packetLossGaugeFraction(packetLossPct)}
        valueText={packetLossPct !== null ? `${packetLossPct}%` : "--"}
        label="Packet Loss (0–10%)"
        color={getLossColor(packetLossPct)}
        compact={compact}
      />
    </div>
  );
}

interface StunTurnProbePanelProps {
  result: StunTurnProbeResult;
  hasTurnConfigured: boolean;
  onRunProbe: () => void;
  title?: string;
}

export function StunTurnProbePanel({
  result,
  hasTurnConfigured,
  onRunProbe,
  title = "Live STUN / TURN Latency & Packet Loss Gauge"
}: StunTurnProbePanelProps) {
  const isRunning =
    result.phase === "gathering_ice" || result.phase === "probing_packets";
  const progressPct =
    result.phase === "gathering_ice"
      ? 22
      : result.phase === "probing_packets"
      ? 25 + Math.round((result.probesSent / Math.max(1, result.probesTotal)) * 75)
      : result.phase === "completed"
      ? 100
      : 0;

  const displayRtt = result.avgRttMs ?? result.turnGatherMs ?? result.stunGatherMs;

  return (
    <div
      style={{
        padding: 14,
        borderRadius: 14,
        background: "rgba(15, 23, 42, 0.72)",
        border: "1px solid rgba(148, 163, 184, 0.25)",
        display: "grid",
        gap: 12
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: "0.94rem" }}>
          <Activity size={16} style={{ color: "var(--accent-cyan)" }} />
          <span>{title}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            className={`badge ${
              result.phase === "completed"
                ? result.qualityTier === "excellent" || result.qualityTier === "good"
                  ? "green"
                  : "amber"
                : result.phase === "failed"
                ? "red"
                : "violet"
            }`}
          >
            {result.phase === "idle"
              ? hasTurnConfigured
                ? "TURN Ready"
                : "STUN Only"
              : result.phase === "gathering_ice"
              ? "Checking ICE..."
              : result.phase === "probing_packets"
              ? `Packet ${result.probesSent}/${result.probesTotal}`
              : result.phase === "failed"
              ? "Blocked"
              : formatQualityLabel(result.qualityTier)}
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={isRunning}
            onClick={onRunProbe}
          >
            <Play size={13} />
            {isRunning
              ? "Probing..."
              : result.phase === "completed" || result.phase === "failed"
              ? "Re-run STUN/TURN Test"
              : "Run STUN/TURN Test"}
          </button>
        </div>
      </div>

      <DualNetworkMetricGauges
        rttMs={displayRtt}
        packetLossPct={result.packetLossPct}
      />

      {isRunning && (
        <div
          style={{
            height: 6,
            borderRadius: 999,
            background: "rgba(148, 163, 184, 0.16)",
            overflow: "hidden"
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${progressPct}%`,
              background: "var(--accent-cyan)",
              transition: "width 200ms ease"
            }}
          />
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: "0.78rem" }}>
        <span className={`badge ${result.stunReachable ? "green" : "amber"}`}>
          {result.stunReachable ? <CheckCircle2 size={13} /> : <TriangleAlert size={13} />}
          {result.stunReachable
            ? `STUN OK${result.stunGatherMs !== null ? ` · ${result.stunGatherMs}ms` : ""}`
            : "STUN: Pending"}
        </span>
        <span className={`badge ${result.turnReachable ? "green" : "amber"}`}>
          {result.turnReachable ? <CheckCircle2 size={13} /> : <TriangleAlert size={13} />}
          {result.turnReachable
            ? `TURN Relay OK${result.turnGatherMs !== null ? ` · ${result.turnGatherMs}ms` : ""}`
            : hasTurnConfigured
            ? "TURN Relay: Unverified"
            : "TURN: Not Configured"}
        </span>
        {result.jitterMs !== null && (
          <span className="badge violet">Jitter: {result.jitterMs} ms</span>
        )}
        {result.minRttMs !== null && result.maxRttMs !== null && (
          <span className="badge">
            Range: {result.minRttMs}–{result.maxRttMs} ms
          </span>
        )}
      </div>

      <div style={{ fontSize: "0.82rem", color: "var(--text-secondary)", lineHeight: 1.45 }}>
        {result.statusMessage}
      </div>
    </div>
  );
}
