import {
  TURN_RELAY_PRESETS,
  evaluateTurnReadiness,
  isValidIceUrl,
  parseTurnUrlsInput
} from "./webrtcConfig.ts";
import type { StunTurnProbeResult } from "./stunTurnProbe.ts";
import type { PublicAppConfig } from "./types.ts";

export type TroubleshootingSeverity = "critical" | "warning" | "ok";

export type TroubleshootingActionType =
  | "apply_metered_tcp_tls_preset"
  | "apply_regional_low_latency_preset"
  | "append_tcp_tls_fallback"
  | "fix_malformed_urls"
  | "save_config"
  | "run_probe";

export interface ConnectionTroubleshootingCard {
  id: string;
  severity: TroubleshootingSeverity;
  title: string;
  summary: string;
  actionLabel?: string;
  actionType?: TroubleshootingActionType;
}

export function findMalformedIceTokens(urlsRaw: string): string[] {
  if (!urlsRaw.trim()) return [];
  return urlsRaw
    .split(/[,\s\n\r]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !isValidIceUrl(part));
}

export function analyzeIceConnectionTroubleshooting(options: {
  urlsRaw: string;
  username: string;
  credential: string;
  savedConfig?: PublicAppConfig | null;
  probeResult: StunTurnProbeResult;
}): ConnectionTroubleshootingCard[] {
  const cards: ConnectionTroubleshootingCard[] = [];
  const malformedTokens = findMalformedIceTokens(options.urlsRaw);
  const readiness = evaluateTurnReadiness(
    options.urlsRaw,
    options.username,
    options.credential
  );
  const trimmedUser = options.username.trim();
  const trimmedCred = options.credential.trim();

  const savedUrls = options.savedConfig?.turnUrls || [];
  const savedUser = (options.savedConfig?.turnUsername || "").trim();
  const savedCred = (options.savedConfig?.turnCredential || "").trim();

  const hasUnsavedChanges =
    JSON.stringify(readiness.validUrls) !== JSON.stringify(savedUrls) ||
    trimmedUser !== savedUser ||
    trimmedCred !== savedCred;

  if (malformedTokens.length > 0) {
    const preview = malformedTokens.slice(0, 2).join(", ");
    cards.push({
      id: "malformed_ice_urls",
      severity: "critical",
      title: `Invalid ICE URL format (${malformedTokens.length})`,
      summary: `Entries (${preview}) must start with turn:, turns:, or stun:. Auto-fix converts host/port lines into valid relay URLs.`,
      actionLabel: "Auto-Fix URL Prefixes",
      actionType: "fix_malformed_urls"
    });
  }

  if (options.urlsRaw.toLowerCase().includes("turn.yourdomain.com")) {
    cards.push({
      id: "placeholder_coturn_host",
      severity: "warning",
      title: "Replace placeholder Coturn hostname",
      summary:
        "Replace turn.yourdomain.com with your VPS domain/IP, or switch to Metered Global Relay for instant setup.",
      actionLabel: "Use Metered Port 80/443",
      actionType: "apply_metered_tcp_tls_preset"
    });
  }

  if (!readiness.hasRelayUrl) {
    cards.push({
      id: "missing_turn_relay",
      severity: "critical",
      title: "No TURN relay configured (mobile calls may drop)",
      summary:
        "STUN-only ICE paths often fail across 4G/5G carrier CGNAT and separate Wi-Fi routers. Apply a TURN preset with TCP 80 & TLS 443.",
      actionLabel: "Apply Port 80 & 443 Preset",
      actionType: "apply_metered_tcp_tls_preset"
    });
  } else {
    if (!readiness.hasTlsOrTcpPort) {
      cards.push({
        id: "udp_only_turn_ports",
        severity: "warning",
        title: "Add TCP 80 / TLS 443 firewall fallback",
        summary:
          "Your relay uses UDP/3478 only. Restricted mobile & office networks often block UDP unless TCP 80 or TURNS 443 is included.",
        actionLabel: "Add TCP/TLS Ports",
        actionType: "append_tcp_tls_fallback"
      });
    }
    if (!readiness.hasCredentials) {
      cards.push({
        id: "missing_turn_credentials",
        severity: "critical",
        title: "Enter TURN username & credential",
        summary:
          "Relay servers reject allocation requests unless both a valid username and credential/password are supplied."
      });
    }
  }

  if (hasUnsavedChanges && readiness.hasRelayUrl && readiness.hasCredentials) {
    cards.push({
      id: "unsaved_turn_changes",
      severity: "warning",
      title: "Unsaved TURN relay changes",
      summary:
        "Save now to push these ICE servers live to all signed-in Android and Web callers.",
      actionLabel: "Save & Sync Now",
      actionType: "save_config"
    });
  }

  const probe = options.probeResult;
  if (probe.phase === "completed") {
    if (readiness.hasRelayUrl && !probe.turnReachable) {
      cards.push({
        id: "probe_turn_rejected",
        severity: "critical",
        title: "TURN server returned no relay candidate",
        summary: probe.stunReachable
          ? `STUN responded (${probe.stunGatherMs ?? 0}ms), but TURN allocation failed. Verify credentials or switch to port 80/443 TLS.`
          : "Neither STUN nor TURN candidates responded. Switch to TLS 443 or test on an open network.",
        actionLabel: "Switch to 80/443 TLS Preset",
        actionType: "apply_metered_tcp_tls_preset"
      });
    } else if ((probe.packetLossPct ?? 0) >= 2.0 || (probe.avgRttMs ?? 0) > 250) {
      cards.push({
        id: "probe_high_loss_or_latency",
        severity: "warning",
        title: `Elevated latency (${probe.avgRttMs ?? 0}ms) or packet loss (${probe.packetLossPct ?? 0}%)`,
        summary:
          "High jitter or packet loss can cause robotic voice or frozen video across networks. Try the regional low-latency preset or re-test.",
        actionLabel: "Try Low-Latency Preset",
        actionType: "apply_regional_low_latency_preset"
      });
    } else if (
      probe.turnReachable &&
      readiness.isReadyForCrossNetwork &&
      !hasUnsavedChanges
    ) {
      cards.push({
        id: "cross_network_verified",
        severity: "ok",
        title: "Cross-network STUN & TURN ICE verified",
        summary: `TURN relay allocation succeeded (${probe.turnGatherMs ?? 0}ms, ${probe.packetLossPct ?? 0}% loss). Mobile ↔ desktop calls can traverse strict NATs.`,
        actionLabel: "Re-test ICE Path",
        actionType: "run_probe"
      });
    }
  } else if (probe.phase === "failed") {
    cards.push({
      id: "probe_failed",
      severity: "critical",
      title: "ICE connectivity probe failed",
      summary:
        "Could not reach STUN/TURN servers from this network. Check internet access or firewall restrictions and re-run.",
      actionLabel: "Re-run Probe",
      actionType: "run_probe"
    });
  } else if (
    probe.phase === "idle" &&
    readiness.isReadyForCrossNetwork &&
    !cards.some((c) => c.severity !== "ok")
  ) {
    cards.push({
      id: "ready_to_verify_probe",
      severity: "ok",
      title: "ICE configuration looks valid — run live verification",
      summary:
        "Test TURN relay candidate allocation, RTT latency, and packet loss right from this browser.",
      actionLabel: "Verify STUN & TURN Now",
      actionType: "run_probe"
    });
  }

  return cards;
}

export function appendTcpTlsFallbackUrls(urlsRaw: string): string {
  const current = parseTurnUrlsInput(urlsRaw);
  const metered =
    TURN_RELAY_PRESETS.find((p) => p.id === "metered_global_tcp")?.urls || [
      "turn:global.relay.metered.ca:80?transport=tcp",
      "turns:global.relay.metered.ca:443?transport=tcp"
    ];
  for (const url of metered) {
    if (!current.includes(url) && current.length < 8 && (url.includes(":80") || url.includes(":443"))) {
      current.push(url);
    }
  }
  return current.join("\n");
}

export function fixMalformedIceUrls(urlsRaw: string): string {
  if (!urlsRaw.trim()) return "";
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urlsRaw.split(/[,\s\n\r]+/)) {
    const token = raw.trim();
    if (!token) continue;
    let candidate = token;
    if (!isValidIceUrl(token)) {
      const stripped = token.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
      const lower = stripped.toLowerCase();
      candidate = lower.startsWith("stun.")
        ? `stun:${stripped}`
        : lower.includes(":443") || lower.includes(":5349")
          ? `turns:${stripped}`
          : `turn:${stripped}`;
    }
    if (isValidIceUrl(candidate) && !seen.has(candidate)) {
      seen.add(candidate);
      out.push(candidate);
      if (out.length >= 8) break;
    }
  }
  return out.join("\n");
}
