import test from "node:test";
import assert from "node:assert/strict";
import {
  createIdleStunTurnProbeResult,
  parseIceCandidateTypeFromSdp,
  summarizeStunTurnProbe
} from "../src/stunTurnProbe.ts";

test("parseIceCandidateTypeFromSdp extracts candidate type accurately", () => {
  assert.equal(
    parseIceCandidateTypeFromSdp(
      "candidate:1 1 udp 2122260223 192.168.1.5 40000 typ host generation 0"
    ),
    "host"
  );
  assert.equal(
    parseIceCandidateTypeFromSdp(
      "candidate:2 1 udp 1686052607 198.51.100.8 40001 typ srflx raddr 192.168.1.5 rport 40000"
    ),
    "srflx"
  );
  assert.equal(
    parseIceCandidateTypeFromSdp(
      "candidate:3 1 tcp 33562623 203.0.113.12 443 typ relay raddr 198.51.100.8 rport 40001 tcptype active"
    ),
    "relay"
  );
  assert.equal(parseIceCandidateTypeFromSdp("not an ice candidate"), null);
});

test("createIdleStunTurnProbeResult initializes clean baseline state", () => {
  const idle = createIdleStunTurnProbeResult(true);
  assert.equal(idle.phase, "idle");
  assert.equal(idle.hasTurnConfigured, true);
  assert.equal(idle.avgRttMs, null);
  assert.equal(idle.packetLossPct, null);
});

test("summarizeStunTurnProbe calculates RTT, jitter, packet loss, and verified TURN diagnosis", () => {
  const healthy = summarizeStunTurnProbe({
    phase: "completed",
    rttsMs: [64, 84, 72, 92],
    probesSent: 4,
    probesTotal: 16,
    candidateTypes: ["host", "srflx", "relay"],
    stunGatherMs: 40,
    turnGatherMs: 112,
    hasTurnConfigured: true
  });

  assert.equal(healthy.stunReachable, true);
  assert.equal(healthy.turnReachable, true);
  assert.equal(healthy.avgRttMs, 78);
  assert.equal(healthy.minRttMs, 64);
  assert.equal(healthy.maxRttMs, 92);
  assert.equal(healthy.jitterMs, 17);
  assert.equal(healthy.packetLossPct, 0);
  assert.equal(healthy.verifiedRoute, "turn_relay");
  assert.equal(healthy.qualityTier, "excellent");
  assert.ok(healthy.diagnosisSummary.includes("TURN relay & STUN verified"));
});

test("summarizeStunTurnProbe detects packet loss and missing TURN relay configuration", () => {
  const lossy = summarizeStunTurnProbe({
    phase: "completed",
    rttsMs: [210, 250, 260, 240],
    probesSent: 16,
    probesTotal: 16,
    candidateTypes: ["host", "srflx", "relay"],
    stunGatherMs: 55,
    turnGatherMs: 130,
    hasTurnConfigured: true
  });
  // 12 lost / 16 sent = 75%
  assert.equal(lossy.packetLossPct, 75);
  assert.equal(lossy.qualityTier, "poor");

  const stunOnly = summarizeStunTurnProbe({
    phase: "completed",
    rttsMs: [38, 42, 40],
    probesSent: 3,
    probesTotal: 16,
    candidateTypes: ["host", "srflx"],
    stunGatherMs: 32,
    turnGatherMs: null,
    hasTurnConfigured: false
  });
  assert.equal(stunOnly.verifiedRoute, "stun_nat");
  assert.ok(stunOnly.diagnosisSummary.includes("no TURN relay configured"));
});
