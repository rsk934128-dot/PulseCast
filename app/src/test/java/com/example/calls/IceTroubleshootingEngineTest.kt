package com.example.calls

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class IceTroubleshootingEngineTest {

    @Test
    fun analyze_emptyConfig_flagsMissingTurnRelayWithPresetAction() {
        val cards = IceTroubleshootingEngine.analyze(
            urlsRaw = "",
            username = "",
            credential = "",
            savedConfig = null,
            probeState = StunTurnProbeState()
        )

        val missingCard = cards.firstOrNull { it.id == "missing_turn_relay" }
        assertTrue(missingCard != null)
        assertEquals(TroubleshootingSeverity.CRITICAL, missingCard?.severity)
        assertEquals(
            TroubleshootingActionType.APPLY_METERED_TCP_TLS_PRESET,
            missingCard?.actionType
        )
    }

    @Test
    fun analyze_udpOnlyRelay_flagsUdpOnlyPortsAndPlaceholderHost() {
        val cards = IceTroubleshootingEngine.analyze(
            urlsRaw = "turn:turn.yourdomain.com:3478?transport=udp",
            username = "",
            credential = "",
            savedConfig = null,
            probeState = StunTurnProbeState()
        )

        assertTrue(cards.any { it.id == "placeholder_coturn_host" && it.severity == TroubleshootingSeverity.WARNING })
        val udpCard = cards.firstOrNull { it.id == "udp_only_turn_ports" }
        assertTrue(udpCard != null)
        assertEquals(TroubleshootingActionType.APPEND_TCP_TLS_FALLBACK, udpCard?.actionType)
        assertTrue(cards.any { it.id == "missing_turn_credentials" && it.severity == TroubleshootingSeverity.CRITICAL })
    }

    @Test
    fun analyze_unsavedValidConfig_promptsSaveAndSync() {
        val cards = IceTroubleshootingEngine.analyze(
            urlsRaw = "turns:global.relay.metered.ca:443?transport=tcp",
            username = "pulse_user",
            credential = "pulse_pass",
            savedConfig = TurnRelayConfig(),
            probeState = StunTurnProbeState()
        )

        val unsavedCard = cards.firstOrNull { it.id == "unsaved_turn_changes" }
        assertTrue(unsavedCard != null)
        assertEquals(TroubleshootingActionType.SAVE_CONFIG, unsavedCard?.actionType)
    }

    @Test
    fun analyze_completedProbeTurnRejected_flagsCriticalPresetSwitch() {
        val saved = TurnRelayConfig(
            urls = listOf("turns:global.relay.metered.ca:443?transport=tcp"),
            username = "u",
            credential = "p"
        )
        val cards = IceTroubleshootingEngine.analyze(
            urlsRaw = saved.urls.joinToString("\n"),
            username = saved.username,
            credential = saved.credential,
            savedConfig = saved,
            probeState = StunTurnProbeState(
                phase = ProbePhase.COMPLETED,
                stunReachable = true,
                stunGatherMs = 45,
                turnReachable = false
            )
        )

        val rejected = cards.firstOrNull { it.id == "probe_turn_rejected" }
        assertTrue(rejected != null)
        assertEquals(TroubleshootingSeverity.CRITICAL, rejected?.severity)
        assertEquals(
            TroubleshootingActionType.APPLY_METERED_TCP_TLS_PRESET,
            rejected?.actionType
        )
    }

    @Test
    fun analyze_completedProbeHighLossAndVerifiedStates() {
        val saved = TurnRelayConfig(
            urls = listOf("turns:global.relay.metered.ca:443?transport=tcp"),
            username = "u",
            credential = "p"
        )

        val highLossCards = IceTroubleshootingEngine.analyze(
            urlsRaw = saved.urls.joinToString("\n"),
            username = saved.username,
            credential = saved.credential,
            savedConfig = saved,
            probeState = StunTurnProbeState(
                phase = ProbePhase.COMPLETED,
                stunReachable = true,
                turnReachable = true,
                avgRttMs = 310,
                packetLossPct = 3.5
            )
        )
        val lossCard = highLossCards.firstOrNull { it.id == "probe_high_loss_or_latency" }
        assertTrue(lossCard != null)
        assertEquals(
            TroubleshootingActionType.APPLY_REGIONAL_LOW_LATENCY_PRESET,
            lossCard?.actionType
        )

        val verifiedCards = IceTroubleshootingEngine.analyze(
            urlsRaw = saved.urls.joinToString("\n"),
            username = saved.username,
            credential = saved.credential,
            savedConfig = saved,
            probeState = StunTurnProbeState(
                phase = ProbePhase.COMPLETED,
                stunReachable = true,
                turnReachable = true,
                turnGatherMs = 64,
                avgRttMs = 48,
                packetLossPct = 0.0
            )
        )
        val okCard = verifiedCards.firstOrNull { it.id == "cross_network_verified" }
        assertTrue(okCard != null)
        assertEquals(TroubleshootingSeverity.OK, okCard?.severity)
        assertEquals(TroubleshootingActionType.RUN_PROBE, okCard?.actionType)
    }

    @Test
    fun analyze_failedAndIdleReadyStates() {
        val saved = TurnRelayConfig(
            urls = listOf("turn:global.relay.metered.ca:80?transport=tcp"),
            username = "u",
            credential = "p"
        )
        val failedCards = IceTroubleshootingEngine.analyze(
            urlsRaw = saved.urls.joinToString("\n"),
            username = saved.username,
            credential = saved.credential,
            savedConfig = saved,
            probeState = StunTurnProbeState(phase = ProbePhase.FAILED)
        )
        assertTrue(failedCards.any { it.id == "probe_failed" && it.severity == TroubleshootingSeverity.CRITICAL })

        val idleReadyCards = IceTroubleshootingEngine.analyze(
            urlsRaw = saved.urls.joinToString("\n"),
            username = saved.username,
            credential = saved.credential,
            savedConfig = saved,
            probeState = StunTurnProbeState(phase = ProbePhase.IDLE)
        )
        assertTrue(idleReadyCards.any { it.id == "ready_to_verify_probe" && it.actionType == TroubleshootingActionType.RUN_PROBE })
    }

    @Test
    fun appendTcpTlsFallback_addsPorts80And443WithoutDuplicates() {
        val updated = IceTroubleshootingEngine.appendTcpTlsFallback(
            "turn:custom.example.com:3478?transport=udp"
        )
        assertTrue(updated.contains("turn:custom.example.com:3478?transport=udp"))
        assertTrue(updated.contains("turn:global.relay.metered.ca:80?transport=tcp"))
        assertTrue(updated.contains("turns:global.relay.metered.ca:443?transport=tcp"))
    }

    @Test
    fun analyze_andFixMalformedUrls_repairsMissingAndHttpSchemes() {
        val raw = "https://global.relay.metered.ca:443?transport=tcp\nrelay.example.com:80"
        val cards = IceTroubleshootingEngine.analyze(
            urlsRaw = raw,
            username = "u",
            credential = "p",
            savedConfig = null,
            probeState = StunTurnProbeState()
        )
        val malformed = cards.firstOrNull { it.id == "malformed_ice_urls" }
        assertTrue(malformed != null)
        assertEquals(TroubleshootingActionType.FIX_MALFORMED_URLS, malformed?.actionType)

        val fixed = IceTroubleshootingEngine.fixMalformedUrls(raw)
        assertTrue(fixed.contains("turns:global.relay.metered.ca:443?transport=tcp"))
        assertTrue(fixed.contains("turn:relay.example.com:80"))
    }
}
