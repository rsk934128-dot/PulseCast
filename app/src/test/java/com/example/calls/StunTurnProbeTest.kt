package com.example.calls

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StunTurnProbeTest {

    @Test
    fun parseCandidateTypeFromSdp_extractsExpectedCandidateTypes() {
        assertEquals(
            "host",
            StunTurnProbeRunner.parseCandidateTypeFromSdp(
                "candidate:1 1 udp 2122260223 192.168.1.10 54321 typ host generation 0"
            )
        )
        assertEquals(
            "srflx",
            StunTurnProbeRunner.parseCandidateTypeFromSdp(
                "candidate:2 1 udp 1686052607 203.0.113.9 54321 typ srflx raddr 192.168.1.10 rport 54321"
            )
        )
        assertEquals(
            "relay",
            StunTurnProbeRunner.parseCandidateTypeFromSdp(
                "candidate:3 1 tcp 33562623 198.51.100.4 443 typ relay raddr 203.0.113.9 rport 54321 tcptype active"
            )
        )
        assertNull(StunTurnProbeRunner.parseCandidateTypeFromSdp("invalid line"))
    }

    @Test
    fun summarizeProbe_verifiedTurnRelay_computesRttJitterAndZeroLoss() {
        val summary = StunTurnProbeCalculator.summarizeProbe(
            phase = ProbePhase.COMPLETED,
            rttsMs = listOf(60, 80, 70, 90),
            probesSent = 4,
            probesTotal = 16,
            candidateTypes = setOf("host", "srflx", "relay"),
            stunGatherMs = 45,
            turnGatherMs = 110,
            hasTurnConfigured = true,
            turnRelayVerified = true
        )

        assertTrue(summary.stunReachable)
        assertTrue(summary.turnReachable)
        assertEquals(75, summary.avgRttMs)
        assertEquals(60, summary.minRttMs)
        assertEquals(90, summary.maxRttMs)
        assertEquals(17, summary.jitterMs)
        assertEquals(0.0, summary.packetLossPct ?: -1.0, 0.01)
        assertEquals(IceRouteType.TURN_RELAY, summary.verifiedRoute)
        assertEquals(NetworkQualityTier.EXCELLENT, summary.qualityTier)
        assertTrue(summary.diagnosisSummary.contains("TURN relay & STUN verified"))
    }

    @Test
    fun summarizeProbe_packetLossAndTurnMissingWarningsAreAccurate() {
        val lossyTurn = StunTurnProbeCalculator.summarizeProbe(
            phase = ProbePhase.COMPLETED,
            rttsMs = listOf(180, 220, 240),
            probesSent = 16,
            probesTotal = 16,
            candidateTypes = setOf("host", "srflx", "relay"),
            stunGatherMs = 50,
            turnGatherMs = 140,
            hasTurnConfigured = true,
            turnRelayVerified = true
        )
        // 13 lost out of 16 = 81.3%
        assertEquals(81.3, lossyTurn.packetLossPct ?: -1.0, 0.1)
        assertEquals(NetworkQualityTier.POOR, lossyTurn.qualityTier)

        val stunOnlyNoTurn = StunTurnProbeCalculator.summarizeProbe(
            phase = ProbePhase.COMPLETED,
            rttsMs = listOf(40, 42, 44),
            probesSent = 3,
            probesTotal = 16,
            candidateTypes = setOf("host", "srflx"),
            stunGatherMs = 35,
            turnGatherMs = null,
            hasTurnConfigured = false,
            turnRelayVerified = false
        )
        assertTrue(stunOnlyNoTurn.stunReachable)
        assertFalse(stunOnlyNoTurn.turnReachable)
        assertEquals(IceRouteType.STUN_NAT, stunOnlyNoTurn.verifiedRoute)
        assertTrue(stunOnlyNoTurn.diagnosisSummary.contains("no TURN relay configured"))

        val turnConfiguredButUnreachable = StunTurnProbeCalculator.summarizeProbe(
            phase = ProbePhase.COMPLETED,
            rttsMs = listOf(50, 52),
            probesSent = 2,
            probesTotal = 16,
            candidateTypes = setOf("host", "srflx"),
            stunGatherMs = 38,
            turnGatherMs = null,
            hasTurnConfigured = true,
            turnRelayVerified = false
        )
        assertTrue(turnConfiguredButUnreachable.diagnosisSummary.contains("no relay candidate"))
    }

    @Test
    fun gaugeFractions_clampCleanlyAcrossBounds() {
        assertEquals(0f, latencyGaugeFraction(null), 0.001f)
        assertEquals(0.5f, latencyGaugeFraction(250), 0.001f)
        assertEquals(1f, latencyGaugeFraction(900), 0.001f)

        assertEquals(0f, packetLossGaugeFraction(null), 0.001f)
        assertEquals(0.03f, packetLossGaugeFraction(0.0), 0.001f)
        assertEquals(0.5f, packetLossGaugeFraction(5.0), 0.001f)
        assertEquals(1f, packetLossGaugeFraction(25.0), 0.001f)
    }
}
