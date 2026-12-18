package com.example.calls

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WebRtcIceConfigTest {

  @Test
  fun parseTurnUrlsInput_filtersInvalidAndDeduplicates() {
    val parsed = WebRtcIceConfig.parseTurnUrlsInput(
      """
      turn:relay.example.com:80?transport=tcp,
      turns:relay.example.com:443?transport=tcp
      http://invalid.example.com
      turn:relay.example.com:80?transport=tcp
      stun:stun.cloudflare.com:3478
      """.trimIndent()
    )

    assertEquals(
      listOf(
        "turn:relay.example.com:80?transport=tcp",
        "turns:relay.example.com:443?transport=tcp",
        "stun:stun.cloudflare.com:3478"
      ),
      parsed
    )
  }

  @Test
  fun hasRelayServer_requiresTurnOrTurnsUrl() {
    assertFalse(WebRtcIceConfig.hasRelayServer(null))
    assertFalse(
      WebRtcIceConfig.hasRelayServer(
        TurnRelayConfig(urls = listOf("stun:stun.cloudflare.com:3478"))
      )
    )
    assertTrue(
      WebRtcIceConfig.hasRelayServer(
        TurnRelayConfig(urls = listOf("turn:a.relay.metered.ca:80?transport=tcp"))
      )
    )
    assertTrue(
      WebRtcIceConfig.hasRelayServer(
        TurnRelayConfig(urls = listOf("turns:a.relay.metered.ca:443?transport=tcp"))
      )
    )
  }

  @Test
  fun buildIceServerSpecs_putsTurnFirstThenDefaultStunServers() {
    val specs = WebRtcIceConfig.buildIceServerSpecs(
      TurnRelayConfig(
        urls = listOf("turns:relay.example.com:443?transport=tcp", "https://bad.url"),
        username = "  demoUser ",
        credential = " demoPass "
      )
    )

    assertEquals(1 + WebRtcIceConfig.DEFAULT_STUN_URLS.size, specs.size)
    assertEquals(listOf("turns:relay.example.com:443?transport=tcp"), specs.first().urls)
    assertEquals("demoUser", specs.first().username)
    assertEquals("demoPass", specs.first().credential)

    val stunOnlySpecs = WebRtcIceConfig.buildIceServerSpecs(null)
    assertEquals(WebRtcIceConfig.DEFAULT_STUN_URLS.size, stunOnlySpecs.size)
    assertNull(stunOnlySpecs.first().username)
  }

  @Test
  fun turnPresetsAndEvaluateTurnReadiness_validateCrossNetworkRequirements() {
    assertTrue(WebRtcIceConfig.TURN_RELAY_PRESETS.isNotEmpty())
    val meteredPreset = WebRtcIceConfig.TURN_RELAY_PRESETS.first { it.id == "metered_global_tcp" }

    val missingCreds = WebRtcIceConfig.evaluateTurnReadiness(
      urlsRaw = meteredPreset.urls.joinToString("\n"),
      username = "",
      credential = ""
    )
    assertTrue(missingCreds.hasRelayUrl)
    assertTrue(missingCreds.hasTlsOrTcpPort)
    assertFalse(missingCreds.hasCredentials)
    assertFalse(missingCreds.isReadyForCrossNetwork)

    val ready = WebRtcIceConfig.evaluateTurnReadiness(
      urlsRaw = meteredPreset.urls.joinToString("\n"),
      username = "relay_user",
      credential = "relay_secret"
    )
    assertTrue(ready.hasRelayUrl)
    assertTrue(ready.hasTlsOrTcpPort)
    assertTrue(ready.hasCredentials)
    assertTrue(ready.isReadyForCrossNetwork)
  }
}
