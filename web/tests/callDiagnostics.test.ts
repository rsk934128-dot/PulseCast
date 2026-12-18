import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyIceRouteType,
  classifyNetworkQuality,
  extractDiagnosticsFromStats,
  formatIceRouteLabel,
  formatNetworkBadgeLabel
} from "../src/callDiagnostics.ts";
import { TURN_RELAY_PRESETS, evaluateTurnReadiness } from "../src/webrtcConfig.ts";

test("classifyIceRouteType prioritizes relay, then STUN/NAT, then Direct P2P", () => {
  assert.equal(classifyIceRouteType("host", "relay"), "turn_relay");
  assert.equal(classifyIceRouteType("relay", "srflx"), "turn_relay");
  assert.equal(classifyIceRouteType("srflx", "host"), "stun_nat");
  assert.equal(classifyIceRouteType("host", "prflx"), "stun_nat");
  assert.equal(classifyIceRouteType("host", "host"), "direct");
  assert.equal(classifyIceRouteType(null, null), "unknown");
});

test("classifyNetworkQuality evaluates state, RTT, and packet loss thresholds", () => {
  assert.equal(classifyNetworkQuality("connecting", 20, 0), "connecting");
  assert.equal(classifyNetworkQuality("reconnecting", 20, 0), "poor");
  assert.equal(classifyNetworkQuality("connected", 85, 0.5), "excellent");
  assert.equal(classifyNetworkQuality("connected", 180, 2.2), "good");
  assert.equal(classifyNetworkQuality("connected", 340, 5.0), "fair");
  assert.equal(classifyNetworkQuality("connected", 600, 9.5), "poor");
});

test("extractDiagnosticsFromStats extracts RTT, loss %, route, and bitrate delta", () => {
  const stats = [
    { id: "t1", type: "transport", selectedCandidatePairId: "cp1" },
    {
      id: "cp1",
      type: "candidate-pair",
      localCandidateId: "lc1",
      remoteCandidateId: "rc1",
      currentRoundTripTime: 0.095
    },
    { id: "lc1", type: "local-candidate", candidateType: "relay" },
    { id: "rc1", type: "remote-candidate", candidateType: "srflx" },
    {
      id: "in1",
      type: "inbound-rtp",
      packetsReceived: 495,
      packetsLost: 5,
      bytesReceived: 120000
    },
    {
      id: "out1",
      type: "outbound-rtp",
      bytesSent: 80000
    }
  ];

  const pass1 = extractDiagnosticsFromStats(stats, {
    rtcStatus: "connected",
    iceConnectionState: "connected",
    hasTurnConfigured: true,
    previousSample: null,
    nowMs: 10000
  });
  assert.equal(pass1.diagnostics.routeType, "turn_relay");
  assert.equal(pass1.diagnostics.qualityTier, "excellent");
  assert.equal(pass1.diagnostics.rttMs, 95);
  assert.equal(pass1.diagnostics.packetLossPct, 1);
  assert.equal(pass1.diagnostics.kbps, null);
  assert.equal(formatIceRouteLabel(pass1.diagnostics.routeType), "TURN Relay");
  assert.equal(formatNetworkBadgeLabel(pass1.diagnostics.qualityTier ? pass1.diagnostics : pass1.diagnostics), "Excellent · TURN · 95ms");

  const stats2 = stats.map((rec) =>
    rec.id === "out1" ? { ...rec, bytesSent: 330000 } : rec
  );
  const pass2 = extractDiagnosticsFromStats(stats2, {
    rtcStatus: "connected",
    iceConnectionState: "connected",
    hasTurnConfigured: true,
    previousSample: pass1.nextSample,
    nowMs: 12000
  });
  // Delta = 250,000 bytes over 2,000 ms => (250000 * 8) / 2000 = 1000 kbps
  assert.equal(pass2.diagnostics.kbps, 1000);
});

test("TURN_RELAY_PRESETS and evaluateTurnReadiness validate cross-network setup", () => {
  assert.ok(TURN_RELAY_PRESETS.length >= 3);
  const metered = TURN_RELAY_PRESETS.find((p) => p.id === "metered_global_tcp");
  assert.ok(metered);

  const withoutCreds = evaluateTurnReadiness(metered.urls.join("\n"), "", "");
  assert.equal(withoutCreds.hasRelayUrl, true);
  assert.equal(withoutCreds.hasTlsOrTcpPort, true);
  assert.equal(withoutCreds.hasCredentials, false);
  assert.equal(withoutCreds.isReadyForCrossNetwork, false);

  const ready = evaluateTurnReadiness(metered.urls.join("\n"), "user1", "pass1");
  assert.equal(ready.hasRelayUrl, true);
  assert.equal(ready.hasTlsOrTcpPort, true);
  assert.equal(ready.hasCredentials, true);
  assert.equal(ready.isReadyForCrossNetwork, true);
});
