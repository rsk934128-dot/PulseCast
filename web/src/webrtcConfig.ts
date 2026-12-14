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
