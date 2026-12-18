package com.example.calls

import org.webrtc.PeerConnection

data class TurnRelayConfig(
    val urls: List<String> = emptyList(),
    val username: String = "",
    val credential: String = ""
) {
    val isConfigured: Boolean
        get() = WebRtcIceConfig.hasRelayServer(this)
}

data class IceServerSpec(
    val urls: List<String>,
    val username: String? = null,
    val credential: String? = null
)

data class TurnRelayPreset(
    val id: String,
    val label: String,
    val badge: String,
    val urls: List<String>,
    val setupGuide: String,
    val transportProtocols: List<String> = emptyList(),
    val recommendedFor: String = ""
)

data class TurnRelayReadiness(
    val validUrls: List<String>,
    val hasRelayUrl: Boolean,
    val hasTlsOrTcpPort: Boolean,
    val hasCredentials: Boolean,
    val isReadyForCrossNetwork: Boolean
)

object WebRtcIceConfig {
    val TURN_RELAY_PRESETS: List<TurnRelayPreset> = listOf(
        TurnRelayPreset(
            id = "metered_global_tcp",
            label = "Metered Global (Port 80 & 443 TLS)",
            badge = "Recommended Mobile",
            urls = listOf(
                "turn:global.relay.metered.ca:80",
                "turn:global.relay.metered.ca:80?transport=tcp",
                "turns:global.relay.metered.ca:443?transport=tcp"
            ),
            setupGuide = "Uses standard HTTP/HTTPS ports (80 TCP & 443 TLS) to bypass strict mobile CGNAT and Wi-Fi firewalls. Paste your Metered OpenRelay or Pro username & credential below.",
            transportProtocols = listOf("UDP 80", "TCP 80", "TLS 443"),
            recommendedFor = "Best for 4G/5G carrier CGNAT & strict office/school Wi-Fi"
        ),
        TurnRelayPreset(
            id = "metered_standard",
            label = "Metered Standard (UDP/TCP 80 & 443)",
            badge = "Low Latency",
            urls = listOf(
                "turn:standard.relay.metered.ca:80",
                "turn:standard.relay.metered.ca:80?transport=tcp",
                "turns:standard.relay.metered.ca:443?transport=tcp"
            ),
            setupGuide = "Balanced regional TURN relay supporting UDP for speed and TCP/TLS fallback for restricted networks.",
            transportProtocols = listOf("UDP 80", "TCP 80", "TLS 443"),
            recommendedFor = "Best for home Wi-Fi ↔ mobile calls prioritizing low jitter"
        ),
        TurnRelayPreset(
            id = "coturn_self_hosted",
            label = "Self-Hosted Coturn (3478 & 5349 TLS)",
            badge = "Custom Server",
            urls = listOf(
                "turn:turn.yourdomain.com:3478?transport=udp",
                "turn:turn.yourdomain.com:3478?transport=tcp",
                "turns:turn.yourdomain.com:5349?transport=tcp"
            ),
            setupGuide = "Replace turn.yourdomain.com with your VPS hostname running Coturn, and enter your Coturn long-term username & password.",
            transportProtocols = listOf("UDP 3478", "TCP 3478", "TLS 5349"),
            recommendedFor = "Dedicated VPS control with custom Coturn credentials"
        ),
        TurnRelayPreset(
            id = "cloudflare_calls_turn",
            label = "Cloudflare / Twilio TLS 443",
            badge = "Enterprise TLS",
            urls = listOf(
                "turn:turn.cloudflare.com:3478?transport=udp",
                "turn:turn.cloudflare.com:3478?transport=tcp",
                "turns:turn.cloudflare.com:5349?transport=tcp"
            ),
            setupGuide = "Enter your Cloudflare Calls or Twilio TURN URLs along with the generated short/long-lived username and credential.",
            transportProtocols = listOf("UDP 3478", "TCP 3478", "TLS 5349"),
            recommendedFor = "Global anycast edge relays & enterprise deployments"
        )
    )

    val DEFAULT_STUN_URLS: List<String> = listOf(
        "stun:stun.l.google.com:19302",
        "stun:stun1.l.google.com:19302",
        "stun:stun2.l.google.com:19302",
        "stun:stun3.l.google.com:19302",
        "stun:stun4.l.google.com:19302",
        "stun:stun.cloudflare.com:3478",
        "stun:stun.relay.metered.ca:80"
    )

    private val VALID_ICE_URL_REGEX = Regex("^(turn|turns|stun):[^\\s]+$")

    fun isValidIceUrl(url: String): Boolean {
        val trimmed = url.trim()
        return trimmed.length in 8..256 && VALID_ICE_URL_REGEX.matches(trimmed)
    }

    fun isRelayUrl(url: String): Boolean {
        val lower = url.trim().lowercase()
        return lower.startsWith("turn:") || lower.startsWith("turns:")
    }

    fun parseTurnUrlsInput(raw: String): List<String> {
        if (raw.isBlank()) return emptyList()
        return raw.split(Regex("[,\\s\\n\\r]+"))
            .map { it.trim() }
            .filter { isValidIceUrl(it) }
            .distinct()
            .take(8)
    }

    fun evaluateTurnReadiness(
        urlsRaw: String,
        username: String,
        credential: String
    ): TurnRelayReadiness {
        val parsed = parseTurnUrlsInput(urlsRaw)
        val hasRelay = parsed.any { isRelayUrl(it) }
        val hasFirewallFriendlyPort = parsed.any { url ->
            val lower = url.lowercase()
            lower.startsWith("turns:") ||
                lower.contains(":443") ||
                lower.contains(":80") ||
                lower.contains("transport=tcp")
        }
        val hasCreds = username.trim().isNotEmpty() && credential.trim().isNotEmpty()
        return TurnRelayReadiness(
            validUrls = parsed,
            hasRelayUrl = hasRelay,
            hasTlsOrTcpPort = hasFirewallFriendlyPort,
            hasCredentials = hasCreds,
            isReadyForCrossNetwork = hasRelay && hasCreds
        )
    }

    fun hasRelayServer(turnConfig: TurnRelayConfig?): Boolean {
        if (turnConfig == null) return false
        return turnConfig.urls.any { isValidIceUrl(it) && isRelayUrl(it) }
    }

    fun buildIceServerSpecs(turnConfig: TurnRelayConfig?): List<IceServerSpec> {
        val specs = mutableListOf<IceServerSpec>()
        val validTurnUrls = turnConfig?.urls
            ?.map { it.trim() }
            ?.filter { isValidIceUrl(it) }
            ?.distinct()
            ?.take(8)
            .orEmpty()

        if (validTurnUrls.isNotEmpty()) {
            specs.add(
                IceServerSpec(
                    urls = validTurnUrls,
                    username = turnConfig?.username?.trim()?.takeIf { it.isNotEmpty() },
                    credential = turnConfig?.credential?.trim()?.takeIf { it.isNotEmpty() }
                )
            )
        }

        DEFAULT_STUN_URLS.forEach { stunUrl ->
            specs.add(IceServerSpec(urls = listOf(stunUrl)))
        }
        return specs
    }

    fun toPeerConnectionIceServers(turnConfig: TurnRelayConfig?): List<PeerConnection.IceServer> {
        return buildIceServerSpecs(turnConfig).map { spec ->
            val builder = PeerConnection.IceServer.builder(spec.urls)
            spec.username?.let { builder.setUsername(it) }
            spec.credential?.let { builder.setPassword(it) }
            builder.createIceServer()
        }
    }
}
