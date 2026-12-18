import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeIceConnectionTroubleshooting,
  appendTcpTlsFallbackUrls,
  fixMalformedIceUrls
} from "../src/iceTroubleshooting.ts";
import { createIdleStunTurnProbeResult } from "../src/stunTurnProbe.ts";

test("flags missing TURN relay when configuration is empty", () => {
  const cards = analyzeIceConnectionTroubleshooting({
    urlsRaw: "",
    username: "",
    credential: "",
    savedConfig: null,
    probeResult: createIdleStunTurnProbeResult(false)
  });

  const missing = cards.find((c) => c.id === "missing_turn_relay");
  assert.ok(missing);
  assert.equal(missing.severity, "critical");
  assert.equal(missing.actionType, "apply_metered_tcp_tls_preset");
});

test("flags placeholder host, UDP-only port, and missing credentials", () => {
  const cards = analyzeIceConnectionTroubleshooting({
    urlsRaw: "turn:turn.yourdomain.com:3478?transport=udp",
    username: "",
    credential: "",
    savedConfig: null,
    probeResult: createIdleStunTurnProbeResult(true)
  });

  assert.ok(cards.some((c) => c.id === "placeholder_coturn_host" && c.severity === "warning"));
  assert.ok(
    cards.some(
      (c) =>
        c.id === "udp_only_turn_ports" && c.actionType === "append_tcp_tls_fallback"
    )
  );
  assert.ok(cards.some((c) => c.id === "missing_turn_credentials" && c.severity === "critical"));
});

test("prompts Save & Sync Now when valid draft differs from saved config", () => {
  const cards = analyzeIceConnectionTroubleshooting({
    urlsRaw: "turns:global.relay.metered.ca:443?transport=tcp",
    username: "relay_user",
    credential: "relay_secret",
    savedConfig: { webBaseUrl: "https://callsync-ten.vercel.app", turnUrls: [] },
    probeResult: createIdleStunTurnProbeResult(true)
  });

  const unsaved = cards.find((c) => c.id === "unsaved_turn_changes");
  assert.ok(unsaved);
  assert.equal(unsaved.actionType, "save_config");
});

test("reports rejected TURN candidate, high latency/loss, verified ICE, and failed probe", () => {
  const savedConfig = {
    webBaseUrl: "https://callsync-ten.vercel.app",
    turnUrls: ["turns:global.relay.metered.ca:443?transport=tcp"],
    turnUsername: "u",
    turnCredential: "p"
  };
  const baseInput = {
    urlsRaw: savedConfig.turnUrls.join("\n"),
    username: "u",
    credential: "p",
    savedConfig
  };

  const rejectedCards = analyzeIceConnectionTroubleshooting({
    ...baseInput,
    probeResult: {
      ...createIdleStunTurnProbeResult(true),
      phase: "completed",
      stunReachable: true,
      stunGatherMs: 42,
      turnReachable: false
    }
  });
  assert.equal(
    rejectedCards.find((c) => c.id === "probe_turn_rejected")?.actionType,
    "apply_metered_tcp_tls_preset"
  );

  const highLossCards = analyzeIceConnectionTroubleshooting({
    ...baseInput,
    probeResult: {
      ...createIdleStunTurnProbeResult(true),
      phase: "completed",
      stunReachable: true,
      turnReachable: true,
      avgRttMs: 280,
      packetLossPct: 2.5
    }
  });
  assert.equal(
    highLossCards.find((c) => c.id === "probe_high_loss_or_latency")?.actionType,
    "apply_regional_low_latency_preset"
  );

  const verifiedCards = analyzeIceConnectionTroubleshooting({
    ...baseInput,
    probeResult: {
      ...createIdleStunTurnProbeResult(true),
      phase: "completed",
      stunReachable: true,
      turnReachable: true,
      turnGatherMs: 55,
      avgRttMs: 40,
      packetLossPct: 0
    }
  });
  const ok = verifiedCards.find((c) => c.id === "cross_network_verified");
  assert.ok(ok);
  assert.equal(ok.severity, "ok");

  const failedCards = analyzeIceConnectionTroubleshooting({
    ...baseInput,
    probeResult: {
      ...createIdleStunTurnProbeResult(true),
      phase: "failed"
    }
  });
  assert.ok(failedCards.some((c) => c.id === "probe_failed" && c.severity === "critical"));
});

test("appendTcpTlsFallbackUrls preserves existing URLs and appends TCP 80 / TLS 443", () => {
  const result = appendTcpTlsFallbackUrls("turn:custom.example.com:3478?transport=udp");
  assert.ok(result.includes("turn:custom.example.com:3478?transport=udp"));
  assert.ok(result.includes("turn:global.relay.metered.ca:80?transport=tcp"));
  assert.ok(result.includes("turns:global.relay.metered.ca:443?transport=tcp"));
});

test("flags malformed ICE URL syntax and auto-fixes prefixes", () => {
  const raw = "https://global.relay.metered.ca:443?transport=tcp\nrelay.example.com:80";
  const cards = analyzeIceConnectionTroubleshooting({
    urlsRaw: raw,
    username: "u",
    credential: "p",
    savedConfig: null,
    probeResult: createIdleStunTurnProbeResult(false)
  });
  const malformed = cards.find((c) => c.id === "malformed_ice_urls");
  assert.ok(malformed);
  assert.equal(malformed.severity, "critical");
  assert.equal(malformed.actionType, "fix_malformed_urls");

  const fixed = fixMalformedIceUrls(raw);
  assert.ok(fixed.includes("turns:global.relay.metered.ca:443?transport=tcp"));
  assert.ok(fixed.includes("turn:relay.example.com:80"));
});
