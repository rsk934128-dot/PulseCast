import type { PublicAppConfig } from "./types";

export const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
  { urls: "stun:stun3.l.google.com:19302" },
  { urls: "stun:stun4.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.relay.metered.ca:80" }
];

const VALID_ICE_URL_REGEX = /^(turn|turns|stun):[^\s]+$/;

export function isValidIceUrl(url: string): boolean {
  const trimmed = url.trim();
  return trimmed.length >= 8 && trimmed.length <= 256 && VALID_ICE_URL_REGEX.test(trimmed);
}

export function isRelayUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower.startsWith("turn:") || lower.startsWith("turns:");
}

export interface TurnRelayPreset {
  id: string;
  label: string;
  badge: string;
  urls: string[];
  setupGuide: string;
  transportProtocols: string[];
  recommendedFor: string;
}

export interface TurnRelayReadiness {
  validUrls: string[];
  hasRelayUrl: boolean;
  hasTlsOrTcpPort: boolean;
  hasCredentials: boolean;
  isReadyForCrossNetwork: boolean;
}

export const TURN_RELAY_PRESETS: TurnRelayPreset[] = [
  {
    id: "metered_global_tcp",
    label: "Metered Global (Port 80 & 443 TLS)",
    badge: "Recommended Mobile",
    urls: [
      "turn:global.relay.metered.ca:80",
      "turn:global.relay.metered.ca:80?transport=tcp",
      "turns:global.relay.metered.ca:443?transport=tcp"
    ],
    setupGuide:
      "Uses standard HTTP/HTTPS ports (80 TCP & 443 TLS) to pass strict mobile CGNAT and corporate Wi-Fi firewalls. Enter your Metered OpenRelay or Pro username & credential below.",
    transportProtocols: ["UDP 80", "TCP 80", "TLS 443"],
    recommendedFor: "Best for 4G/5G carrier CGNAT & strict office/school Wi-Fi"
  },
  {
    id: "metered_standard",
    label: "Metered Standard (UDP/TCP 80 & 443)",
    badge: "Low Latency",
    urls: [
      "turn:standard.relay.metered.ca:80",
      "turn:standard.relay.metered.ca:80?transport=tcp",
      "turns:standard.relay.metered.ca:443?transport=tcp"
    ],
    setupGuide:
      "Balanced regional TURN relay supporting fast UDP media and TCP/TLS fallback across ISPs.",
    transportProtocols: ["UDP 80", "TCP 80", "TLS 443"],
    recommendedFor: "Best for home Wi-Fi ↔ mobile calls prioritizing low jitter"
  },
  {
    id: "coturn_self_hosted",
    label: "Self-Hosted Coturn (3478 & 5349 TLS)",
    badge: "Custom Server",
    urls: [
      "turn:turn.yourdomain.com:3478?transport=udp",
      "turn:turn.yourdomain.com:3478?transport=tcp",
      "turns:turn.yourdomain.com:5349?transport=tcp"
    ],
    setupGuide:
      "Replace turn.yourdomain.com with your VPS domain running Coturn and supply your Coturn long-term username & password.",
    transportProtocols: ["UDP 3478", "TCP 3478", "TLS 5349"],
    recommendedFor: "Dedicated VPS control with custom Coturn credentials"
  },
  {
    id: "cloudflare_calls_turn",
    label: "Cloudflare / Twilio TLS 443",
    badge: "Enterprise TLS",
    urls: [
      "turn:turn.cloudflare.com:3478?transport=udp",
      "turn:turn.cloudflare.com:3478?transport=tcp",
      "turns:turn.cloudflare.com:5349?transport=tcp"
    ],
    setupGuide:
      "Enter your Cloudflare Calls or Twilio TURN URLs together with the generated username & credential.",
    transportProtocols: ["UDP 3478", "TCP 3478", "TLS 5349"],
    recommendedFor: "Global anycast edge relays & enterprise deployments"
  }
];

export function parseTurnUrlsInput(raw: string): string[] {
  if (!raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\s\n\r]+/)) {
    const trimmed = part.trim();
    if (!trimmed || !isValidIceUrl(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= 8) break;
  }
  return out;
}

export function evaluateTurnReadiness(
  urlsRaw: string,
  username: string,
  credential: string
): TurnRelayReadiness {
  const validUrls = parseTurnUrlsInput(urlsRaw);
  const hasRelayUrl = validUrls.some(isRelayUrl);
  const hasTlsOrTcpPort = validUrls.some((url) => {
    const lower = url.toLowerCase();
    return (
      lower.startsWith("turns:") ||
      lower.includes(":443") ||
      lower.includes(":80") ||
      lower.includes("transport=tcp")
    );
  });
  const hasCredentials = username.trim().length > 0 && credential.trim().length > 0;
  return {
    validUrls,
    hasRelayUrl,
    hasTlsOrTcpPort,
    hasCredentials,
    isReadyForCrossNetwork: hasRelayUrl && hasCredentials
  };
}

export function buildIceConfiguration(publicAppConfig?: PublicAppConfig | null): {
  iceServers: RTCIceServer[];
  hasTurnRelay: boolean;
  rtcConfig: RTCConfiguration;
} {
  const iceServers: RTCIceServer[] = [];
  let hasTurnRelay = false;

  const cloudTurnUrls = (publicAppConfig?.turnUrls || [])
    .map((u) => (typeof u === "string" ? u.trim() : ""))
    .filter((u) => isValidIceUrl(u))
    .slice(0, 8);

  if (cloudTurnUrls.length > 0) {
    const entry: RTCIceServer = { urls: cloudTurnUrls };
    const username = publicAppConfig?.turnUsername?.trim();
    const credential = publicAppConfig?.turnCredential?.trim();
    if (username) entry.username = username;
    if (credential) entry.credential = credential;
    iceServers.push(entry);
    if (cloudTurnUrls.some(isRelayUrl)) {
      hasTurnRelay = true;
    }
  }

  const envUrlsRaw = import.meta.env.VITE_WEBRTC_TURN_URLS as string | undefined;
  if (envUrlsRaw) {
    const envUrls = parseTurnUrlsInput(envUrlsRaw);
    if (envUrls.length > 0) {
      const entry: RTCIceServer = { urls: envUrls };
      const envUser = (import.meta.env.VITE_WEBRTC_TURN_USERNAME as string | undefined)?.trim();
      const envCred = (import.meta.env.VITE_WEBRTC_TURN_CREDENTIAL as string | undefined)?.trim();
      if (envUser) entry.username = envUser;
      if (envCred) entry.credential = envCred;
      iceServers.push(entry);
      if (envUrls.some(isRelayUrl)) {
        hasTurnRelay = true;
      }
    }
  }

  iceServers.push(...DEFAULT_STUN_SERVERS);

  return {
    iceServers,
    hasTurnRelay,
    rtcConfig: {
      iceServers,
      iceCandidatePoolSize: 4,
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require"
    }
  };
}
