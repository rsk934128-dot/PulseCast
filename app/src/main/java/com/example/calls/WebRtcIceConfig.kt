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

object WebRtcIceConfig {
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
