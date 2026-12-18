package com.example.calls

import org.webrtc.RTCStatsReport
import kotlin.math.roundToInt

enum class NetworkQualityTier {
    EXCELLENT,
    GOOD,
    FAIR,
    POOR,
    CONNECTING
}

enum class IceRouteType {
    DIRECT,
    STUN_NAT,
    TURN_RELAY,
    UNKNOWN
}

data class CallNetworkDiagnostics(
    val qualityTier: NetworkQualityTier = NetworkQualityTier.CONNECTING,
    val routeType: IceRouteType = IceRouteType.UNKNOWN,
    val rttMs: Int? = null,
    val packetLossPct: Double? = null,
    val kbps: Int? = null,
    val iceConnectionState: String = "new",
    val hasTurnConfigured: Boolean = false,
    val localCandidateType: String? = null,
    val remoteCandidateType: String? = null
)

data class DiagnosticsStatRecord(
    val id: String,
    val type: String,
    val members: Map<String, Any>
)

data class DiagnosticsBitrateSample(
    val totalBytes: Long,
    val timestampMs: Long
)

data class DiagnosticsExtractionResult(
    val diagnostics: CallNetworkDiagnostics,
    val nextSample: DiagnosticsBitrateSample?
)

object CallNetworkDiagnosticsEngine {
    fun classifyIceRouteType(
        localCandidateType: String?,
        remoteCandidateType: String?
    ): IceRouteType {
        val local = localCandidateType?.trim()?.lowercase().orEmpty()
        val remote = remoteCandidateType?.trim()?.lowercase().orEmpty()
        if (local == "relay" || remote == "relay") {
            return IceRouteType.TURN_RELAY
        }
        if (local == "srflx" || local == "prflx" || remote == "srflx" || remote == "prflx") {
            return IceRouteType.STUN_NAT
        }
        if (local == "host" || remote == "host") {
            return IceRouteType.DIRECT
        }
        return IceRouteType.UNKNOWN
    }

    fun classifyNetworkQuality(
        rtcState: RtcConnectionState,
        rttMs: Int?,
        packetLossPct: Double?
    ): NetworkQualityTier {
        if (rtcState != RtcConnectionState.CONNECTED) {
            return if (rtcState == RtcConnectionState.RECONNECTING || rtcState == RtcConnectionState.UNAVAILABLE) {
                NetworkQualityTier.POOR
            } else {
                NetworkQualityTier.CONNECTING
            }
        }
        val latency = rttMs ?: 80
        val loss = packetLossPct ?: 0.0
        return when {
            latency <= 120 && loss < 1.5 -> NetworkQualityTier.EXCELLENT
            latency <= 250 && loss < 4.0 -> NetworkQualityTier.GOOD
            latency <= 450 && loss < 8.0 -> NetworkQualityTier.FAIR
            else -> NetworkQualityTier.POOR
        }
    }

    fun formatRouteLabel(routeType: IceRouteType): String = when (routeType) {
        IceRouteType.TURN_RELAY -> "TURN Relay"
        IceRouteType.STUN_NAT -> "NAT / STUN"
        IceRouteType.DIRECT -> "Direct P2P"
        IceRouteType.UNKNOWN -> "Discovering Path"
    }

    fun formatQualityLabel(tier: NetworkQualityTier): String = when (tier) {
        NetworkQualityTier.EXCELLENT -> "Excellent"
        NetworkQualityTier.GOOD -> "Good"
        NetworkQualityTier.FAIR -> "Fair"
        NetworkQualityTier.POOR -> "Poor"
        NetworkQualityTier.CONNECTING -> "Connecting"
    }

    fun formatCompactBadge(diag: CallNetworkDiagnostics): String {
        val route = when (diag.routeType) {
            IceRouteType.TURN_RELAY -> "TURN"
            IceRouteType.STUN_NAT -> "STUN"
            IceRouteType.DIRECT -> "Direct"
            IceRouteType.UNKNOWN -> if (diag.hasTurnConfigured) "ICE" else "STUN"
        }
        val rttPart = diag.rttMs?.let { "${it}ms" }
        return when {
            diag.qualityTier == NetworkQualityTier.CONNECTING -> "$route · Connecting"
            rttPart != null -> "${formatQualityLabel(diag.qualityTier)} · $route · $rttPart"
            else -> "${formatQualityLabel(diag.qualityTier)} · $route"
        }
    }

    fun extractFromRtcStatsReport(
        report: RTCStatsReport,
        rtcState: RtcConnectionState,
        iceConnectionState: String,
        hasTurnConfigured: Boolean,
        previousSample: DiagnosticsBitrateSample?,
        nowMs: Long = System.currentTimeMillis()
    ): DiagnosticsExtractionResult {
        val records = report.statsMap.values.map { stat ->
            DiagnosticsStatRecord(
                id = stat.id,
                type = stat.type,
                members = stat.members
            )
        }
        return extractFromRecords(
            records = records,
            rtcState = rtcState,
            iceConnectionState = iceConnectionState,
            hasTurnConfigured = hasTurnConfigured,
            previousSample = previousSample,
            nowMs = nowMs
        )
    }

    fun extractFromRecords(
        records: List<DiagnosticsStatRecord>,
        rtcState: RtcConnectionState,
        iceConnectionState: String,
        hasTurnConfigured: Boolean,
        previousSample: DiagnosticsBitrateSample?,
        nowMs: Long = System.currentTimeMillis()
    ): DiagnosticsExtractionResult {
        val byId = records.associateBy { it.id }

        val transportSelectedPairId = records
            .firstOrNull { it.type == "transport" && it.members["selectedCandidatePairId"] != null }
            ?.members?.get("selectedCandidatePairId")?.toString()

        val activePair = transportSelectedPairId?.let { byId[it] }
            ?: records.firstOrNull { record ->
                record.type == "candidate-pair" &&
                    (record.members["nominated"] == true ||
                        record.members["selected"] == true ||
                        record.members["state"]?.toString() == "succeeded")
            }

        val localCandId = activePair?.members?.get("localCandidateId")?.toString()
        val remoteCandId = activePair?.members?.get("remoteCandidateId")?.toString()
        val localType = localCandId?.let { byId[it]?.members?.get("candidateType")?.toString() }
        val remoteType = remoteCandId?.let { byId[it]?.members?.get("candidateType")?.toString() }
        val routeType = classifyIceRouteType(localType, remoteType)

        val rawRttSec = (activePair?.members?.get("currentRoundTripTime") as? Number)?.toDouble()
        val rttMs = rawRttSec?.takeIf { it >= 0.0 }?.let { (it * 1000.0).roundToInt() }

        var packetsReceived = 0L
        var packetsLost = 0L
        var totalBytes = 0L
        records.forEach { rec ->
            if (rec.type == "inbound-rtp") {
                packetsReceived += (rec.members["packetsReceived"] as? Number)?.toLong()?.coerceAtLeast(0L) ?: 0L
                packetsLost += (rec.members["packetsLost"] as? Number)?.toLong()?.coerceAtLeast(0L) ?: 0L
                totalBytes += (rec.members["bytesReceived"] as? Number)?.toLong()?.coerceAtLeast(0L) ?: 0L
            } else if (rec.type == "outbound-rtp") {
                totalBytes += (rec.members["bytesSent"] as? Number)?.toLong()?.coerceAtLeast(0L) ?: 0L
            }
        }

        val totalPackets = packetsReceived + packetsLost
        val packetLossPct = if (totalPackets > 0L) {
            ((packetsLost.toDouble() / totalPackets.toDouble()) * 1000.0).roundToInt() / 10.0
        } else {
            null
        }

        val kbps = if (previousSample != null && totalBytes >= previousSample.totalBytes) {
            val deltaMs = (nowMs - previousSample.timestampMs).coerceAtLeast(1L)
            if (deltaMs >= 400L) {
                val deltaBytes = totalBytes - previousSample.totalBytes
                (((deltaBytes * 8.0) / deltaMs)).roundToInt().coerceAtLeast(0)
            } else {
                null
            }
        } else {
            null
        }

        val nextSample = if (totalBytes > 0L) {
            DiagnosticsBitrateSample(totalBytes = totalBytes, timestampMs = nowMs)
        } else {
            previousSample
        }

        val qualityTier = classifyNetworkQuality(
            rtcState = rtcState,
            rttMs = rttMs,
            packetLossPct = packetLossPct
        )

        return DiagnosticsExtractionResult(
            diagnostics = CallNetworkDiagnostics(
                qualityTier = qualityTier,
                routeType = routeType,
                rttMs = rttMs,
                packetLossPct = packetLossPct,
                kbps = kbps,
                iceConnectionState = iceConnectionState,
                hasTurnConfigured = hasTurnConfigured,
                localCandidateType = localType,
                remoteCandidateType = remoteType
            ),
            nextSample = nextSample
        )
    }
}
