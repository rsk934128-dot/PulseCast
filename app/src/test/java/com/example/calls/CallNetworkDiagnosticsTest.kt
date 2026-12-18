package com.example.calls

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class CallNetworkDiagnosticsTest {

    @Test
    fun classifyIceRouteType_prioritizesRelayOverSrflxAndHost() {
        assertEquals(
            IceRouteType.TURN_RELAY,
            CallNetworkDiagnosticsEngine.classifyIceRouteType("host", "relay")
        )
        assertEquals(
            IceRouteType.TURN_RELAY,
            CallNetworkDiagnosticsEngine.classifyIceRouteType("relay", "srflx")
        )
        assertEquals(
            IceRouteType.STUN_NAT,
            CallNetworkDiagnosticsEngine.classifyIceRouteType("srflx", "host")
        )
        assertEquals(
            IceRouteType.STUN_NAT,
            CallNetworkDiagnosticsEngine.classifyIceRouteType("host", "prflx")
        )
        assertEquals(
            IceRouteType.DIRECT,
            CallNetworkDiagnosticsEngine.classifyIceRouteType("host", "host")
        )
        assertEquals(
            IceRouteType.UNKNOWN,
            CallNetworkDiagnosticsEngine.classifyIceRouteType(null, null)
        )
    }

    @Test
    fun classifyNetworkQuality_mapsRttAndLossAndState() {
        assertEquals(
            NetworkQualityTier.CONNECTING,
            CallNetworkDiagnosticsEngine.classifyNetworkQuality(
                rtcState = RtcConnectionState.CONNECTING,
                rttMs = 30,
                packetLossPct = 0.0
            )
        )
        assertEquals(
            NetworkQualityTier.POOR,
            CallNetworkDiagnosticsEngine.classifyNetworkQuality(
                rtcState = RtcConnectionState.RECONNECTING,
                rttMs = 30,
                packetLossPct = 0.0
            )
        )
        assertEquals(
            NetworkQualityTier.EXCELLENT,
            CallNetworkDiagnosticsEngine.classifyNetworkQuality(
                rtcState = RtcConnectionState.CONNECTED,
                rttMs = 65,
                packetLossPct = 0.4
            )
        )
        assertEquals(
            NetworkQualityTier.GOOD,
            CallNetworkDiagnosticsEngine.classifyNetworkQuality(
                rtcState = RtcConnectionState.CONNECTED,
                rttMs = 190,
                packetLossPct = 2.0
            )
        )
        assertEquals(
            NetworkQualityTier.FAIR,
            CallNetworkDiagnosticsEngine.classifyNetworkQuality(
                rtcState = RtcConnectionState.CONNECTED,
                rttMs = 360,
                packetLossPct = 5.5
            )
        )
        assertEquals(
            NetworkQualityTier.POOR,
            CallNetworkDiagnosticsEngine.classifyNetworkQuality(
                rtcState = RtcConnectionState.CONNECTED,
                rttMs = 620,
                packetLossPct = 10.2
            )
        )
    }

    @Test
    fun extractFromRecords_extractsTurnRelayMetricsAndBitrateDelta() {
        val records = listOf(
            DiagnosticsStatRecord(
                id = "transport_1",
                type = "transport",
                members = mapOf("selectedCandidatePairId" to "pair_1")
            ),
            DiagnosticsStatRecord(
                id = "pair_1",
                type = "candidate-pair",
                members = mapOf(
                    "localCandidateId" to "cand_local",
                    "remoteCandidateId" to "cand_remote",
                    "currentRoundTripTime" to 0.084
                )
            ),
            DiagnosticsStatRecord(
                id = "cand_local",
                type = "local-candidate",
                members = mapOf("candidateType" to "relay")
            ),
            DiagnosticsStatRecord(
                id = "cand_remote",
                type = "remote-candidate",
                members = mapOf("candidateType" to "srflx")
            ),
            DiagnosticsStatRecord(
                id = "in_audio",
                type = "inbound-rtp",
                members = mapOf(
                    "packetsReceived" to 990L,
                    "packetsLost" to 10L,
                    "bytesReceived" to 150_000L
                )
            ),
            DiagnosticsStatRecord(
                id = "out_audio",
                type = "outbound-rtp",
                members = mapOf("bytesSent" to 100_000L)
            )
        )

        val firstPass = CallNetworkDiagnosticsEngine.extractFromRecords(
            records = records,
            rtcState = RtcConnectionState.CONNECTED,
            iceConnectionState = "CONNECTED",
            hasTurnConfigured = true,
            previousSample = null,
            nowMs = 10_000L
        )
        assertEquals(IceRouteType.TURN_RELAY, firstPass.diagnostics.routeType)
        assertEquals(NetworkQualityTier.EXCELLENT, firstPass.diagnostics.qualityTier)
        assertEquals(84, firstPass.diagnostics.rttMs)
        assertEquals(1.0, firstPass.diagnostics.packetLossPct ?: -1.0, 0.05)
        assertNull(firstPass.diagnostics.kbps)
        assertNotNull(firstPass.nextSample)
        assertEquals("Excellent · TURN · 84ms", CallNetworkDiagnosticsEngine.formatCompactBadge(firstPass.diagnostics))

        // Second pass 2 seconds later with +200,000 bytes => (200_000 * 8) / 2000 = 800 kbps
        val updatedRecords = records.map { rec ->
            if (rec.id == "out_audio") {
                rec.copy(members = mapOf("bytesSent" to 300_000L))
            } else {
                rec
            }
        }
        val secondPass = CallNetworkDiagnosticsEngine.extractFromRecords(
            records = updatedRecords,
            rtcState = RtcConnectionState.CONNECTED,
            iceConnectionState = "CONNECTED",
            hasTurnConfigured = true,
            previousSample = firstPass.nextSample,
            nowMs = 12_000L
        )
        assertEquals(800, secondPass.diagnostics.kbps)
    }
}
