package com.example.calls

enum class TroubleshootingSeverity {
    CRITICAL,
    WARNING,
    OK
}

enum class TroubleshootingActionType {
    APPLY_METERED_TCP_TLS_PRESET,
    APPLY_REGIONAL_LOW_LATENCY_PRESET,
    APPEND_TCP_TLS_FALLBACK,
    FIX_MALFORMED_URLS,
    SAVE_CONFIG,
    RUN_PROBE
}

data class ConnectionTroubleshootingCardModel(
    val id: String,
    val severity: TroubleshootingSeverity,
    val title: String,
    val summary: String,
    val actionLabel: String? = null,
    val actionType: TroubleshootingActionType? = null
)

object IceTroubleshootingEngine {

    fun analyze(
        urlsRaw: String,
        username: String,
        credential: String,
        savedConfig: TurnRelayConfig?,
        probeState: StunTurnProbeState
    ): List<ConnectionTroubleshootingCardModel> {
        val cards = mutableListOf<ConnectionTroubleshootingCardModel>()
        val malformedTokens = findMalformedTokens(urlsRaw)
        val readiness = WebRtcIceConfig.evaluateTurnReadiness(urlsRaw, username, credential)
        val normalizedUrls = readiness.validUrls
        val trimmedUser = username.trim()
        val trimmedCred = credential.trim()

        val savedUrls = savedConfig?.urls.orEmpty()
        val hasUnsavedChanges = normalizedUrls != savedUrls ||
            trimmedUser != savedConfig?.username?.trim().orEmpty() ||
            trimmedCred != savedConfig?.credential?.trim().orEmpty()

        if (malformedTokens.isNotEmpty()) {
            val preview = malformedTokens.take(2).joinToString(", ")
            cards.add(
                ConnectionTroubleshootingCardModel(
                    id = "malformed_ice_urls",
                    severity = TroubleshootingSeverity.CRITICAL,
                    title = "Invalid ICE URL format (${malformedTokens.size})",
                    summary = "Entries ($preview) must start with turn:, turns:, or stun:. Auto-fix converts host/port lines into valid relay URLs.",
                    actionLabel = "Auto-Fix URL Prefixes",
                    actionType = TroubleshootingActionType.FIX_MALFORMED_URLS
                )
            )
        }

        if (urlsRaw.contains("turn.yourdomain.com", ignoreCase = true)) {
            cards.add(
                ConnectionTroubleshootingCardModel(
                    id = "placeholder_coturn_host",
                    severity = TroubleshootingSeverity.WARNING,
                    title = "Replace placeholder Coturn hostname",
                    summary = "Replace turn.yourdomain.com with your VPS domain/IP, or switch to Metered Global Relay for instant setup.",
                    actionLabel = "Use Metered Port 80/443",
                    actionType = TroubleshootingActionType.APPLY_METERED_TCP_TLS_PRESET
                )
            )
        }

        if (!readiness.hasRelayUrl) {
            cards.add(
                ConnectionTroubleshootingCardModel(
                    id = "missing_turn_relay",
                    severity = TroubleshootingSeverity.CRITICAL,
                    title = "No TURN relay configured (mobile calls may drop)",
                    summary = "STUN-only ICE paths often fail across 4G/5G carrier CGNAT and separate Wi-Fi routers. Apply a TURN preset with TCP 80 & TLS 443.",
                    actionLabel = "Apply Port 80 & 443 Preset",
                    actionType = TroubleshootingActionType.APPLY_METERED_TCP_TLS_PRESET
                )
            )
        } else {
            if (!readiness.hasTlsOrTcpPort) {
                cards.add(
                    ConnectionTroubleshootingCardModel(
                        id = "udp_only_turn_ports",
                        severity = TroubleshootingSeverity.WARNING,
                        title = "Add TCP 80 / TLS 443 firewall fallback",
                        summary = "Your relay uses UDP/3478 only. Restricted mobile & office networks often block UDP unless TCP 80 or TURNS 443 is included.",
                        actionLabel = "Add TCP/TLS Ports",
                        actionType = TroubleshootingActionType.APPEND_TCP_TLS_FALLBACK
                    )
                )
            }
            if (!readiness.hasCredentials) {
                cards.add(
                    ConnectionTroubleshootingCardModel(
                        id = "missing_turn_credentials",
                        severity = TroubleshootingSeverity.CRITICAL,
                        title = "Enter TURN username & credential",
                        summary = "Relay servers reject allocation requests unless both a valid username and credential/password are supplied."
                    )
                )
            }
        }

        if (hasUnsavedChanges && readiness.hasRelayUrl && readiness.hasCredentials) {
            cards.add(
                ConnectionTroubleshootingCardModel(
                    id = "unsaved_turn_changes",
                    severity = TroubleshootingSeverity.WARNING,
                    title = "Unsaved TURN relay changes",
                    summary = "Save now to push these ICE servers live to all signed-in Android and Web callers.",
                    actionLabel = "Save & Sync Now",
                    actionType = TroubleshootingActionType.SAVE_CONFIG
                )
            )
        }

        when (probeState.phase) {
            ProbePhase.COMPLETED -> {
                if (readiness.hasRelayUrl && !probeState.turnReachable) {
                    cards.add(
                        ConnectionTroubleshootingCardModel(
                            id = "probe_turn_rejected",
                            severity = TroubleshootingSeverity.CRITICAL,
                            title = "TURN server returned no relay candidate",
                            summary = if (probeState.stunReachable) {
                                "STUN responded (${probeState.stunGatherMs ?: 0}ms), but TURN allocation failed. Verify credentials or switch to port 80/443 TLS."
                            } else {
                                "Neither STUN nor TURN candidates responded. Switch to TLS 443 or test on an open network."
                            },
                            actionLabel = "Switch to 80/443 TLS Preset",
                            actionType = TroubleshootingActionType.APPLY_METERED_TCP_TLS_PRESET
                        )
                    )
                } else if ((probeState.packetLossPct ?: 0.0) >= 2.0 || (probeState.avgRttMs ?: 0) > 250) {
                    cards.add(
                        ConnectionTroubleshootingCardModel(
                            id = "probe_high_loss_or_latency",
                            severity = TroubleshootingSeverity.WARNING,
                            title = "Elevated latency (${probeState.avgRttMs ?: 0}ms) or packet loss (${probeState.packetLossPct ?: 0.0}%)",
                            summary = "High jitter or packet loss can cause robotic voice or frozen video across networks. Try the regional low-latency preset or re-test.",
                            actionLabel = "Try Low-Latency Preset",
                            actionType = TroubleshootingActionType.APPLY_REGIONAL_LOW_LATENCY_PRESET
                        )
                    )
                } else if (probeState.turnReachable && readiness.isReadyForCrossNetwork && !hasUnsavedChanges) {
                    cards.add(
                        ConnectionTroubleshootingCardModel(
                            id = "cross_network_verified",
                            severity = TroubleshootingSeverity.OK,
                            title = "Cross-network STUN & TURN ICE verified",
                            summary = "TURN relay allocation succeeded (${probeState.turnGatherMs ?: 0}ms, ${probeState.packetLossPct ?: 0.0}% loss). Mobile ↔ desktop calls can traverse strict NATs.",
                            actionLabel = "Re-test ICE Path",
                            actionType = TroubleshootingActionType.RUN_PROBE
                        )
                    )
                }
            }
            ProbePhase.FAILED -> {
                cards.add(
                    ConnectionTroubleshootingCardModel(
                        id = "probe_failed",
                        severity = TroubleshootingSeverity.CRITICAL,
                        title = "ICE connectivity probe failed",
                        summary = "Could not reach STUN/TURN servers from this network. Check internet access or firewall restrictions and re-run.",
                        actionLabel = "Re-run Probe",
                        actionType = TroubleshootingActionType.RUN_PROBE
                    )
                )
            }
            ProbePhase.IDLE -> {
                if (readiness.isReadyForCrossNetwork && cards.none { it.severity != TroubleshootingSeverity.OK }) {
                    cards.add(
                        ConnectionTroubleshootingCardModel(
                            id = "ready_to_verify_probe",
                            severity = TroubleshootingSeverity.OK,
                            title = "ICE configuration looks valid — run live verification",
                            summary = "Test TURN relay candidate allocation, RTT latency, and packet loss right from this device.",
                            actionLabel = "Verify STUN & TURN Now",
                            actionType = TroubleshootingActionType.RUN_PROBE
                        )
                    )
                }
            }
            ProbePhase.GATHERING_ICE,
            ProbePhase.PROBING_PACKETS -> Unit
        }

        return cards
    }

    fun appendTcpTlsFallback(urlsRaw: String): String {
        val current = WebRtcIceConfig.parseTurnUrlsInput(urlsRaw).toMutableList()
        val fallbacks = listOf(
            "turn:global.relay.metered.ca:80?transport=tcp",
            "turns:global.relay.metered.ca:443?transport=tcp"
        )
        fallbacks.forEach { url ->
            if (!current.contains(url) && current.size < 8) {
                current.add(url)
            }
        }
        return current.joinToString("\n")
    }

    fun findMalformedTokens(urlsRaw: String): List<String> {
        if (urlsRaw.isBlank()) return emptyList()
        return urlsRaw.split(Regex("[,\\s\\n\\r]+"))
            .map { it.trim() }
            .filter { it.isNotEmpty() && !WebRtcIceConfig.isValidIceUrl(it) }
    }

    fun fixMalformedUrls(urlsRaw: String): String {
        if (urlsRaw.isBlank()) return ""
        val fixed = urlsRaw.split(Regex("[,\\s\\n\\r]+"))
            .mapNotNull { raw ->
                val token = raw.trim()
                if (token.isEmpty()) return@mapNotNull null
                if (WebRtcIceConfig.isValidIceUrl(token)) return@mapNotNull token
                val strippedScheme = token
                    .replace(Regex("^https?://", RegexOption.IGNORE_CASE), "")
                    .trimEnd('/')
                val lower = strippedScheme.lowercase()
                val candidate = when {
                    lower.startsWith("stun.") -> "stun:$strippedScheme"
                    lower.contains(":443") || lower.contains(":5349") -> "turns:$strippedScheme"
                    else -> "turn:$strippedScheme"
                }
                candidate.takeIf { WebRtcIceConfig.isValidIceUrl(it) }
            }
            .distinct()
            .take(8)
        return fixed.joinToString("\n")
    }
}
