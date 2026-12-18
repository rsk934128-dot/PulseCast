package com.example.calls

import android.content.Context
import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.math.abs
import kotlin.math.roundToInt

enum class ProbePhase {
    IDLE,
    GATHERING_ICE,
    PROBING_PACKETS,
    COMPLETED,
    FAILED
}

data class StunTurnProbeState(
    val phase: ProbePhase = ProbePhase.IDLE,
    val statusMessage: String = "Run a live STUN/TURN probe to test cross-network latency & packet loss.",
    val stunReachable: Boolean = false,
    val turnReachable: Boolean = false,
    val stunGatherMs: Int? = null,
    val turnGatherMs: Int? = null,
    val candidateTypes: Set<String> = emptySet(),
    val probesSent: Int = 0,
    val probesTotal: Int = StunTurnProbeCalculator.DEFAULT_PROBE_COUNT,
    val probesReceived: Int = 0,
    val avgRttMs: Int? = null,
    val minRttMs: Int? = null,
    val maxRttMs: Int? = null,
    val jitterMs: Int? = null,
    val packetLossPct: Double? = null,
    val verifiedRoute: IceRouteType = IceRouteType.UNKNOWN,
    val qualityTier: NetworkQualityTier = NetworkQualityTier.CONNECTING,
    val hasTurnConfigured: Boolean = false,
    val diagnosisSummary: String = ""
)

object StunTurnProbeCalculator {
    const val DEFAULT_PROBE_COUNT = 16

    fun summarizeProbe(
        phase: ProbePhase,
        rttsMs: List<Int>,
        probesSent: Int,
        probesTotal: Int,
        candidateTypes: Set<String>,
        stunGatherMs: Int?,
        turnGatherMs: Int?,
        hasTurnConfigured: Boolean,
        turnRelayVerified: Boolean,
        fallbackStatsRttMs: Int? = null
    ): StunTurnProbeState {
        val stunReachable = candidateTypes.contains("srflx") || candidateTypes.contains("prflx")
        val turnReachable = candidateTypes.contains("relay")

        val effectiveSamples = if (rttsMs.isNotEmpty()) {
            rttsMs
        } else if (fallbackStatsRttMs != null && fallbackStatsRttMs >= 0) {
            listOf(fallbackStatsRttMs)
        } else {
            emptyList()
        }

        val avgRttMs = effectiveSamples.takeIf { it.isNotEmpty() }?.let { list ->
            list.average().roundToInt()
        }
        val minRttMs = effectiveSamples.minOrNull()
        val maxRttMs = effectiveSamples.maxOrNull()
        val jitterMs = if (effectiveSamples.size >= 2) {
            var deltaSum = 0
            for (i in 1 until effectiveSamples.size) {
                deltaSum += abs(effectiveSamples[i] - effectiveSamples[i - 1])
            }
            (deltaSum.toDouble() / (effectiveSamples.size - 1)).roundToInt()
        } else if (effectiveSamples.size == 1) {
            0
        } else {
            null
        }

        val receivedCount = rttsMs.size
        val packetLossPct = when {
            probesSent > 0 && (rttsMs.isNotEmpty() || phase == ProbePhase.COMPLETED) -> {
                val lost = (probesSent - receivedCount).coerceAtLeast(0)
                ((lost.toDouble() / probesSent.toDouble()) * 1000.0).roundToInt() / 10.0
            }
            fallbackStatsRttMs != null && phase == ProbePhase.COMPLETED -> 0.0
            else -> null
        }

        val verifiedRoute = when {
            turnReachable && (turnRelayVerified || hasTurnConfigured) -> IceRouteType.TURN_RELAY
            stunReachable -> IceRouteType.STUN_NAT
            candidateTypes.contains("host") -> IceRouteType.DIRECT
            else -> IceRouteType.UNKNOWN
        }

        val qualityTier = when (phase) {
            ProbePhase.IDLE,
            ProbePhase.GATHERING_ICE,
            ProbePhase.PROBING_PACKETS -> NetworkQualityTier.CONNECTING
            ProbePhase.FAILED -> NetworkQualityTier.POOR
            ProbePhase.COMPLETED -> CallNetworkDiagnosticsEngine.classifyNetworkQuality(
                rtcState = RtcConnectionState.CONNECTED,
                rttMs = avgRttMs ?: turnGatherMs ?: stunGatherMs,
                packetLossPct = packetLossPct
            )
        }

        val diagnosisSummary = when (phase) {
            ProbePhase.IDLE -> ""
            ProbePhase.GATHERING_ICE -> "Discovering STUN & TURN ICE candidates across network interfaces…"
            ProbePhase.PROBING_PACKETS -> "Measuring live round-trip latency & packet loss ($probesSent/$probesTotal)…"
            ProbePhase.FAILED -> "ICE probe timed out before reaching relay/STUN servers. Check internet connectivity or firewall rules."
            ProbePhase.COMPLETED -> buildDiagnosisSummary(
                stunReachable = stunReachable,
                turnReachable = turnReachable,
                hasTurnConfigured = hasTurnConfigured,
                avgRttMs = avgRttMs,
                packetLossPct = packetLossPct ?: 0.0
            )
        }

        return StunTurnProbeState(
            phase = phase,
            statusMessage = diagnosisSummary.ifBlank {
                "Run a live STUN/TURN probe to test cross-network latency & packet loss."
            },
            stunReachable = stunReachable,
            turnReachable = turnReachable,
            stunGatherMs = stunGatherMs,
            turnGatherMs = turnGatherMs,
            candidateTypes = candidateTypes,
            probesSent = probesSent,
            probesTotal = probesTotal,
            probesReceived = receivedCount,
            avgRttMs = avgRttMs,
            minRttMs = minRttMs,
            maxRttMs = maxRttMs,
            jitterMs = jitterMs,
            packetLossPct = packetLossPct,
            verifiedRoute = verifiedRoute,
            qualityTier = qualityTier,
            hasTurnConfigured = hasTurnConfigured,
            diagnosisSummary = diagnosisSummary
        )
    }

    private fun buildDiagnosisSummary(
        stunReachable: Boolean,
        turnReachable: Boolean,
        hasTurnConfigured: Boolean,
        avgRttMs: Int?,
        packetLossPct: Double
    ): String {
        return when {
            hasTurnConfigured && turnReachable && packetLossPct < 2.0 && (avgRttMs ?: 0) <= 220 ->
                "TURN relay & STUN verified. Ready for mobile ↔ desktop cross-network calls with low latency."
            hasTurnConfigured && turnReachable ->
                "TURN relay reachable, but elevated loss (${packetLossPct}%) or latency (${avgRttMs ?: 0} ms) detected on this network."
            hasTurnConfigured && !turnReachable && stunReachable ->
                "STUN responded, but configured TURN server returned no relay candidate. Verify TURN credentials & TCP/TLS ports."
            !hasTurnConfigured && stunReachable ->
                "STUN reachable, but no TURN relay configured — calls across 4G/5G CGNAT or strict Wi-Fi may fail without TURN."
            else ->
                "Neither STUN nor TURN candidates could be gathered. Network may block WebRTC UDP/TCP traffic."
        }
    }
}

class StunTurnProbeRunner(context: Context) {
    private val appContext = context.applicationContext
    private val runnerJob = SupervisorJob()
    private val scope = CoroutineScope(runnerJob + Dispatchers.Main.immediate)
    private var activeProbeJob: Job? = null

    private val _state = MutableStateFlow(StunTurnProbeState())
    val state: StateFlow<StunTurnProbeState> = _state.asStateFlow()

    fun startProbe(turnConfig: TurnRelayConfig?) {
        activeProbeJob?.cancel()
        val hasTurnConfigured = WebRtcIceConfig.hasRelayServer(turnConfig)
        _state.value = StunTurnProbeCalculator.summarizeProbe(
            phase = ProbePhase.GATHERING_ICE,
            rttsMs = emptyList(),
            probesSent = 0,
            probesTotal = StunTurnProbeCalculator.DEFAULT_PROBE_COUNT,
            candidateTypes = emptySet(),
            stunGatherMs = null,
            turnGatherMs = null,
            hasTurnConfigured = hasTurnConfigured,
            turnRelayVerified = false
        )

        activeProbeJob = scope.launch {
            runCatching {
                executeWebRtcProbe(turnConfig, hasTurnConfigured)
            }.onFailure { error ->
                if (error is CancellationException) throw error
                val current = _state.value
                _state.value = current.copy(
                    phase = ProbePhase.FAILED,
                    statusMessage = error.message?.takeIf { it.isNotBlank() }
                        ?: "Could not complete WebRTC STUN/TURN probe on this device.",
                    qualityTier = NetworkQualityTier.POOR,
                    diagnosisSummary = error.message?.takeIf { it.isNotBlank() }
                        ?: "WebRTC diagnostics unavailable on this device."
                )
            }
        }
    }

    fun stop() {
        activeProbeJob?.cancel()
        activeProbeJob = null
    }

    fun dispose() {
        stop()
        runnerJob.cancel()
    }

    private suspend fun executeWebRtcProbe(
        turnConfig: TurnRelayConfig?,
        hasTurnConfigured: Boolean
    ) {
        var factory: PeerConnectionFactory? = null
        var pc1: PeerConnection? = null
        var pc2: PeerConnection? = null
        var dc1: DataChannel? = null
        var dc2: DataChannel? = null

        try {
            val probeStartMs = SystemClock.elapsedRealtime()
            val candidateTypes = ConcurrentHashMap.newKeySet<String>()
            var stunGatherMs: Int? = null
            var turnGatherMs: Int? = null
            val gatheredCandidates1 = CopyOnWriteArrayList<IceCandidate>()
            val gatheredCandidates2 = CopyOnWriteArrayList<IceCandidate>()
            val gatheringComplete1 = CompletableDeferred<Unit>()
            val dcOpen = CompletableDeferred<Unit>()
            val sentTimestampsNs = ConcurrentHashMap<Int, Long>()
            val rttSamples = CopyOnWriteArrayList<Int>()

            factory = withContext(Dispatchers.Default) {
                PeerConnectionFactory.initialize(
                    PeerConnectionFactory.InitializationOptions.builder(appContext)
                        .setEnableInternalTracer(false)
                        .createInitializationOptions()
                )
                PeerConnectionFactory.builder().createPeerConnectionFactory()
            }

            val iceServers = WebRtcIceConfig.toPeerConnectionIceServers(turnConfig)
            val rtcConfig1 = PeerConnection.RTCConfiguration(iceServers).apply {
                sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
                iceTransportsType = PeerConnection.IceTransportsType.ALL
                tcpCandidatePolicy = PeerConnection.TcpCandidatePolicy.ENABLED
                iceCandidatePoolSize = 2
            }
            val rtcConfig2 = PeerConnection.RTCConfiguration(iceServers).apply {
                sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
                iceTransportsType = if (hasTurnConfigured) {
                    PeerConnection.IceTransportsType.RELAY
                } else {
                    PeerConnection.IceTransportsType.ALL
                }
                tcpCandidatePolicy = PeerConnection.TcpCandidatePolicy.ENABLED
                iceCandidatePoolSize = 2
            }

            fun publishState(
                phase: ProbePhase,
                probesSent: Int,
                fallbackRttMs: Int? = null
            ) {
                _state.value = StunTurnProbeCalculator.summarizeProbe(
                    phase = phase,
                    rttsMs = rttSamples.toList(),
                    probesSent = probesSent,
                    probesTotal = StunTurnProbeCalculator.DEFAULT_PROBE_COUNT,
                    candidateTypes = candidateTypes.toSet(),
                    stunGatherMs = stunGatherMs,
                    turnGatherMs = turnGatherMs,
                    hasTurnConfigured = hasTurnConfigured,
                    turnRelayVerified = candidateTypes.contains("relay"),
                    fallbackStatsRttMs = fallbackRttMs
                )
            }

            pc1 = factory.createPeerConnection(rtcConfig1, object : ProbePeerObserver() {
                override fun onIceCandidate(candidate: IceCandidate?) {
                    val sdp = candidate?.sdp ?: return
                    val type = parseCandidateTypeFromSdp(sdp)
                    val elapsed = (SystemClock.elapsedRealtime() - probeStartMs).toInt().coerceAtLeast(1)
                    if (type != null) {
                        candidateTypes.add(type)
                        if ((type == "srflx" || type == "prflx") && stunGatherMs == null) {
                            stunGatherMs = elapsed
                        }
                        if (type == "relay" && turnGatherMs == null) {
                            turnGatherMs = elapsed
                        }
                        scope.launch {
                            publishState(ProbePhase.GATHERING_ICE, 0)
                        }
                    }
                    gatheredCandidates1.add(candidate)
                }

                override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState?) {
                    if (newState == PeerConnection.IceGatheringState.COMPLETE) {
                        gatheringComplete1.complete(Unit)
                    }
                }
            }) ?: error("Unable to create local ICE probe peer.")

            pc2 = factory.createPeerConnection(rtcConfig2, object : ProbePeerObserver() {
                override fun onIceCandidate(candidate: IceCandidate?) {
                    val cand = candidate ?: return
                    gatheredCandidates2.add(cand)
                }

                override fun onDataChannel(channel: DataChannel?) {
                    dc2 = channel
                    channel?.registerObserver(object : DataChannel.Observer {
                        override fun onBufferedAmountChange(previousAmount: Long) {}
                        override fun onStateChange() {}
                        override fun onMessage(buffer: DataChannel.Buffer?) {
                            val data = buffer?.data ?: return
                            val bytes = ByteArray(data.remaining())
                            data.get(bytes)
                            val msg = String(bytes, Charsets.UTF_8)
                            if (msg.startsWith("PING:")) {
                                val ack = "PONG:" + msg.removePrefix("PING:")
                                val outBytes = ack.toByteArray(Charsets.UTF_8)
                                runCatching {
                                    channel.send(DataChannel.Buffer(ByteBuffer.wrap(outBytes), false))
                                }
                            }
                        }
                    })
                }
            }) ?: error("Unable to create responder ICE probe peer.")

            dc1 = pc1.createDataChannel(
                "pulsecast_probe",
                DataChannel.Init().apply {
                    ordered = false
                    maxRetransmits = 0
                }
            )
            dc1.registerObserver(object : DataChannel.Observer {
                override fun onBufferedAmountChange(previousAmount: Long) {}
                override fun onStateChange() {
                    if (dc1.state() == DataChannel.State.OPEN) {
                        dcOpen.complete(Unit)
                    }
                }

                override fun onMessage(buffer: DataChannel.Buffer?) {
                    val data = buffer?.data ?: return
                    val bytes = ByteArray(data.remaining())
                    data.get(bytes)
                    val msg = String(bytes, Charsets.UTF_8)
                    if (msg.startsWith("PONG:")) {
                        val seq = msg.removePrefix("PONG:").toIntOrNull() ?: return
                        val sentNs = sentTimestampsNs.remove(seq) ?: return
                        val rttMs = ((SystemClock.elapsedRealtimeNanos() - sentNs) / 1_000_000.0)
                            .roundToInt()
                            .coerceAtLeast(1)
                        rttSamples.add(rttMs)
                    }
                }
            })

            val offer = awaitCreateOffer(pc1)
            awaitSetLocalDescription(pc1, offer)
            awaitSetRemoteDescription(pc2, offer)
            val answer = awaitCreateAnswer(pc2)
            awaitSetLocalDescription(pc2, answer)
            awaitSetRemoteDescription(pc1, answer)

            // Wait up to 3.5s for STUN/TURN candidates to finish gathering
            withTimeoutOrNull(3_500L) { gatheringComplete1.await() }

            // If TURN relay candidates were gathered, force relay-only routing for end-to-end TURN packet testing
            val useRelayOnly = candidateTypes.contains("relay")
            gatheredCandidates1.forEach { cand ->
                val cType = parseCandidateTypeFromSdp(cand.sdp)
                if (!useRelayOnly || cType == "relay") {
                    runCatching { pc2.addIceCandidate(cand) }
                }
            }
            gatheredCandidates2.forEach { cand ->
                val cType = parseCandidateTypeFromSdp(cand.sdp)
                if (!useRelayOnly || cType == "relay") {
                    runCatching { pc1.addIceCandidate(cand) }
                }
            }

            withTimeoutOrNull(3_000L) { dcOpen.await() }

            if (dc1.state() == DataChannel.State.OPEN) {
                val total = StunTurnProbeCalculator.DEFAULT_PROBE_COUNT
                for (seq in 1..total) {
                    sentTimestampsNs[seq] = SystemClock.elapsedRealtimeNanos()
                    val payload = "PING:$seq".toByteArray(Charsets.UTF_8)
                    runCatching {
                        dc1.send(DataChannel.Buffer(ByteBuffer.wrap(payload), false))
                    }
                    publishState(ProbePhase.PROBING_PACKETS, probesSent = seq)
                    delay(70L)
                }
                // Wait briefly for trailing PONG packets to arrive
                delay(450L)
                val fallbackRtt = readCandidatePairRttMs(pc1)
                publishState(
                    phase = ProbePhase.COMPLETED,
                    probesSent = total,
                    fallbackRttMs = fallbackRtt
                )
            } else {
                // DataChannel did not open (e.g., restricted/offline network or TURN auth failed):
                // Still report accurate ICE discovery + stats RTT results
                val fallbackRtt = readCandidatePairRttMs(pc1)
                val completedPhase = if (candidateTypes.contains("srflx") || candidateTypes.contains("relay")) {
                    ProbePhase.COMPLETED
                } else {
                    ProbePhase.FAILED
                }
                publishState(
                    phase = completedPhase,
                    probesSent = 0,
                    fallbackRttMs = fallbackRtt
                )
            }
        } finally {
            runCatching { dc1?.dispose() }
            runCatching { dc2?.dispose() }
            runCatching { pc1?.close() }
            runCatching { pc1?.dispose() }
            runCatching { pc2?.close() }
            runCatching { pc2?.dispose() }
            runCatching { factory?.dispose() }
        }
    }

    private suspend fun readCandidatePairRttMs(pc: PeerConnection): Int? {
        val deferred = CompletableDeferred<Int?>()
        runCatching {
            pc.getStats { report ->
                val result = CallNetworkDiagnosticsEngine.extractFromRtcStatsReport(
                    report = report,
                    rtcState = RtcConnectionState.CONNECTED,
                    iceConnectionState = "connected",
                    hasTurnConfigured = true,
                    previousSample = null
                )
                deferred.complete(result.diagnostics.rttMs)
            }
        }.onFailure { deferred.complete(null) }
        return withTimeoutOrNull(800L) { deferred.await() }
    }

    private suspend fun awaitCreateOffer(pc: PeerConnection): SessionDescription {
        val deferred = CompletableDeferred<SessionDescription>()
        pc.createOffer(object : SdpObserver {
            override fun onCreateSuccess(desc: SessionDescription?) {
                if (desc != null) deferred.complete(desc)
                else deferred.completeExceptionally(IllegalStateException("Null SDP offer"))
            }
            override fun onSetSuccess() {}
            override fun onCreateFailure(error: String?) {
                deferred.completeExceptionally(IllegalStateException(error ?: "Offer failed"))
            }
            override fun onSetFailure(error: String?) {}
        }, MediaConstraints())
        return deferred.await()
    }

    private suspend fun awaitCreateAnswer(pc: PeerConnection): SessionDescription {
        val deferred = CompletableDeferred<SessionDescription>()
        pc.createAnswer(object : SdpObserver {
            override fun onCreateSuccess(desc: SessionDescription?) {
                if (desc != null) deferred.complete(desc)
                else deferred.completeExceptionally(IllegalStateException("Null SDP answer"))
            }
            override fun onSetSuccess() {}
            override fun onCreateFailure(error: String?) {
                deferred.completeExceptionally(IllegalStateException(error ?: "Answer failed"))
            }
            override fun onSetFailure(error: String?) {}
        }, MediaConstraints())
        return deferred.await()
    }

    private suspend fun awaitSetLocalDescription(pc: PeerConnection, desc: SessionDescription) {
        val deferred = CompletableDeferred<Unit>()
        pc.setLocalDescription(object : SdpObserver {
            override fun onCreateSuccess(d: SessionDescription?) {}
            override fun onSetSuccess() { deferred.complete(Unit) }
            override fun onCreateFailure(error: String?) {}
            override fun onSetFailure(error: String?) {
                deferred.completeExceptionally(IllegalStateException(error ?: "setLocalDescription failed"))
            }
        }, desc)
        deferred.await()
    }

    private suspend fun awaitSetRemoteDescription(pc: PeerConnection, desc: SessionDescription) {
        val deferred = CompletableDeferred<Unit>()
        pc.setRemoteDescription(object : SdpObserver {
            override fun onCreateSuccess(d: SessionDescription?) {}
            override fun onSetSuccess() { deferred.complete(Unit) }
            override fun onCreateFailure(error: String?) {}
            override fun onSetFailure(error: String?) {
                deferred.completeExceptionally(IllegalStateException(error ?: "setRemoteDescription failed"))
            }
        }, desc)
        deferred.await()
    }

    private open class ProbePeerObserver : PeerConnection.Observer {
        override fun onSignalingChange(newState: PeerConnection.SignalingState?) {}
        override fun onIceConnectionChange(newState: PeerConnection.IceConnectionState?) {}
        override fun onIceConnectionReceivingChange(receiving: Boolean) {}
        override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState?) {}
        override fun onIceCandidate(candidate: IceCandidate?) {}
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
        override fun onAddStream(stream: MediaStream?) {}
        override fun onRemoveStream(stream: MediaStream?) {}
        override fun onDataChannel(dataChannel: DataChannel?) {}
        override fun onRenegotiationNeeded() {}
        override fun onAddTrack(receiver: RtpReceiver?, mediaStreams: Array<out MediaStream>?) {}
    }

    companion object {
        fun parseCandidateTypeFromSdp(sdp: String): String? {
            val match = Regex("\\btyp\\s+(host|srflx|prflx|relay)\\b", RegexOption.IGNORE_CASE)
                .find(sdp)
            return match?.groupValues?.getOrNull(1)?.lowercase()
        }
    }
}
