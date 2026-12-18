package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoFixHigh
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.CloudDone
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.calls.ConnectionTroubleshootingCardModel
import com.example.calls.IceTroubleshootingEngine
import com.example.calls.StunTurnProbeDiagnosticCard
import com.example.calls.StunTurnProbeRunner
import com.example.calls.TroubleshootingActionType
import com.example.calls.TroubleshootingSeverity
import com.example.calls.TurnRelayConfig
import com.example.calls.WebRtcIceConfig
import com.example.data.PublicAppConfig
import com.example.ui.theme.EmeraldMint

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AdminTurnRelayCard(
    publicAppConfig: PublicAppConfig?,
    onSaveTurnConfig: (turnUrlsRaw: String, turnUsername: String, turnCredential: String) -> Unit,
    modifier: Modifier = Modifier
) {
    var urlsInput by remember(publicAppConfig?.turnUrls) {
        mutableStateOf(publicAppConfig?.turnUrls?.joinToString("\n").orEmpty())
    }
    var usernameInput by remember(publicAppConfig?.turnUsername) {
        mutableStateOf(publicAppConfig?.turnUsername.orEmpty())
    }
    var credentialInput by remember(publicAppConfig?.turnCredential) {
        mutableStateOf(publicAppConfig?.turnCredential.orEmpty())
    }
    var selectedPresetId by remember { mutableStateOf<String?>(null) }

    val savedTurnConfig = remember(publicAppConfig) {
        publicAppConfig?.toTurnRelayConfig()
    }
    val isConfigured = remember(savedTurnConfig) {
        WebRtcIceConfig.hasRelayServer(savedTurnConfig)
    }
    val readiness = remember(urlsInput, usernameInput, credentialInput) {
        WebRtcIceConfig.evaluateTurnReadiness(urlsInput, usernameInput, credentialInput)
    }
    val activePreset = remember(selectedPresetId) {
        WebRtcIceConfig.TURN_RELAY_PRESETS.firstOrNull { it.id == selectedPresetId }
            ?: WebRtcIceConfig.TURN_RELAY_PRESETS.first()
    }
    val adminContext = LocalContext.current
    val probeRunner = remember(adminContext) { StunTurnProbeRunner(adminContext) }
    val probeState by probeRunner.state.collectAsStateWithLifecycle()
    DisposableEffect(probeRunner) {
        onDispose { probeRunner.dispose() }
    }

    val troubleshootingCards = remember(
        urlsInput,
        usernameInput,
        credentialInput,
        savedTurnConfig,
        probeState
    ) {
        IceTroubleshootingEngine.analyze(
            urlsRaw = urlsInput,
            username = usernameInput,
            credential = credentialInput,
            savedConfig = savedTurnConfig,
            probeState = probeState
        )
    }

    fun runDraftProbe() {
        val draftConfig = TurnRelayConfig(
            urls = WebRtcIceConfig.parseTurnUrlsInput(urlsInput),
            username = usernameInput.trim(),
            credential = credentialInput.trim()
        )
        probeRunner.startProbe(draftConfig)
    }

    fun handleTroubleshootingAction(actionType: TroubleshootingActionType) {
        when (actionType) {
            TroubleshootingActionType.APPLY_METERED_TCP_TLS_PRESET -> {
                val preset = WebRtcIceConfig.TURN_RELAY_PRESETS
                    .firstOrNull { it.id == "metered_global_tcp" }
                    ?: WebRtcIceConfig.TURN_RELAY_PRESETS.first()
                selectedPresetId = preset.id
                urlsInput = preset.urls.joinToString("\n")
            }
            TroubleshootingActionType.APPLY_REGIONAL_LOW_LATENCY_PRESET -> {
                val preset = WebRtcIceConfig.TURN_RELAY_PRESETS
                    .firstOrNull { it.id == "metered_standard" }
                    ?: WebRtcIceConfig.TURN_RELAY_PRESETS.first()
                selectedPresetId = preset.id
                urlsInput = preset.urls.joinToString("\n")
            }
            TroubleshootingActionType.APPEND_TCP_TLS_FALLBACK -> {
                urlsInput = IceTroubleshootingEngine.appendTcpTlsFallback(urlsInput)
            }
            TroubleshootingActionType.FIX_MALFORMED_URLS -> {
                urlsInput = IceTroubleshootingEngine.fixMalformedUrls(urlsInput)
            }
            TroubleshootingActionType.SAVE_CONFIG -> {
                onSaveTurnConfig(urlsInput, usernameInput, credentialInput)
            }
            TroubleshootingActionType.RUN_PROBE -> {
                runDraftProbe()
            }
        }
    }

    Card(
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f)
        ),
        modifier = modifier
            .fillMaxWidth()
            .testTag("admin_turn_relay_card")
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(
                        imageVector = if (isConfigured) Icons.Filled.CloudDone else Icons.Filled.Public,
                        contentDescription = null,
                        tint = if (isConfigured) EmeraldMint else MaterialTheme.colorScheme.primary
                    )
                    Text(
                        text = "Cross-Network TURN Relay",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                Surface(
                    color = if (isConfigured) {
                        EmeraldMint.copy(alpha = 0.16f)
                    } else {
                        MaterialTheme.colorScheme.secondaryContainer
                    },
                    shape = RoundedCornerShape(999.dp)
                ) {
                    Text(
                        text = if (isConfigured) "Relay Active" else "STUN Only",
                        color = if (isConfigured) EmeraldMint else MaterialTheme.colorScheme.onSecondaryContainer,
                        style = MaterialTheme.typography.labelSmall,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                    )
                }
            }

            Text(
                text = "Calls between mobile data (4G/5G CGNAT) and separate Wi-Fi networks require a TURN/TURNS relay server (port 80/443 TCP & TLS). Saved settings sync automatically to both Android & Web.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(
                        imageVector = Icons.Filled.Tune,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp),
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Text(
                        text = "Guided Setup Presets",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold
                    )
                }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    WebRtcIceConfig.TURN_RELAY_PRESETS.forEach { preset ->
                        val isSelected = selectedPresetId == preset.id
                        FilterChip(
                            selected = isSelected,
                            onClick = {
                                selectedPresetId = preset.id
                                urlsInput = preset.urls.joinToString("\n")
                            },
                            label = {
                                Text(
                                    text = "${preset.label} · ${preset.badge}",
                                    style = MaterialTheme.typography.labelSmall
                                )
                            },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.16f),
                                selectedLabelColor = MaterialTheme.colorScheme.primary
                            ),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("admin_turn_preset_${preset.id}")
                        )
                    }
                }
                Surface(
                    color = MaterialTheme.colorScheme.surface.copy(alpha = 0.65f),
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("admin_turn_setup_guide")
                ) {
                    Column(
                        modifier = Modifier.padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        if (activePreset.recommendedFor.isNotBlank()) {
                            Text(
                                text = activePreset.recommendedFor,
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.testTag("admin_preset_recommended_for")
                            )
                        }
                        if (activePreset.transportProtocols.isNotEmpty()) {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                                modifier = Modifier.testTag("admin_preset_protocols_row")
                            ) {
                                activePreset.transportProtocols.forEach { protocol ->
                                    Surface(
                                        color = MaterialTheme.colorScheme.primary.copy(alpha = 0.12f),
                                        shape = RoundedCornerShape(999.dp)
                                    ) {
                                        Text(
                                            text = protocol,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.primary,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                        )
                                    }
                                }
                            }
                        }
                        Text(
                            text = activePreset.setupGuide,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Text(
                            text = activePreset.urls.joinToString("  •  "),
                            style = MaterialTheme.typography.labelSmall.copy(fontFamily = FontFamily.Monospace),
                            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.85f),
                            modifier = Modifier.testTag("admin_preset_urls_preview")
                        )
                    }
                }
            }

            OutlinedTextField(
                value = urlsInput,
                onValueChange = { urlsInput = it },
                label = { Text("TURN / TURNS Server URLs (comma or newline separated)") },
                placeholder = {
                    Text("turn:global.relay.metered.ca:80?transport=tcp\nturns:global.relay.metered.ca:443?transport=tcp")
                },
                minLines = 2,
                maxLines = 4,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("admin_turn_urls_input")
            )

            OutlinedTextField(
                value = usernameInput,
                onValueChange = { usernameInput = it },
                label = { Text("TURN Username") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("admin_turn_username_input")
            )

            OutlinedTextField(
                value = credentialInput,
                onValueChange = { credentialInput = it },
                label = { Text("TURN Credential / Password") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("admin_turn_credential_input")
            )

            Surface(
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.65f),
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(
                    width = 1.dp,
                    color = if (readiness.isReadyForCrossNetwork) {
                        EmeraldMint.copy(alpha = 0.45f)
                    } else {
                        MaterialTheme.colorScheme.outlineVariant
                    }
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("admin_turn_readiness_checklist")
            ) {
                Column(
                    modifier = Modifier.padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = if (readiness.isReadyForCrossNetwork) {
                            "Ready for cross-network Android & Web calls"
                        } else {
                            "Cross-Network Readiness Check"
                        },
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = if (readiness.isReadyForCrossNetwork) EmeraldMint else MaterialTheme.colorScheme.onSurface
                    )
                    TurnReadinessCheckRow(
                        label = "TURN / TURNS relay URL configured (${readiness.validUrls.size} valid)",
                        passed = readiness.hasRelayUrl
                    )
                    TurnReadinessCheckRow(
                        label = "Mobile-friendly TCP 80 / TLS 443 transport included",
                        passed = readiness.hasTlsOrTcpPort
                    )
                    TurnReadinessCheckRow(
                        label = "Relay username & credential provided",
                        passed = readiness.hasCredentials
                    )
                }
            }

            if (troubleshootingCards.isNotEmpty()) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("admin_troubleshooting_section")
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Filled.AutoFixHigh,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp),
                            tint = MaterialTheme.colorScheme.primary
                        )
                        Text(
                            text = "Automated ICE Troubleshooting",
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    troubleshootingCards.forEach { card ->
                        TroubleshootingCardItem(
                            card = card,
                            onAction = { actionType -> handleTroubleshootingAction(actionType) }
                        )
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Button(
                    onClick = { onSaveTurnConfig(urlsInput, usernameInput, credentialInput) },
                    modifier = Modifier
                        .weight(1f)
                        .minimumInteractiveComponentSize()
                        .testTag("admin_save_turn_button")
                ) {
                    Icon(Icons.Filled.CloudDone, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Save Relay")
                }

                if (urlsInput.isNotBlank() || isConfigured) {
                    OutlinedButton(
                        onClick = {
                            selectedPresetId = null
                            urlsInput = ""
                            usernameInput = ""
                            credentialInput = ""
                            onSaveTurnConfig("", "", "")
                        },
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("admin_clear_turn_button")
                    ) {
                        Text("Clear")
                    }
                }
            }

            StunTurnProbeDiagnosticCard(
                probeState = probeState,
                hasTurnConfigured = readiness.hasRelayUrl,
                onRunProbe = { runDraftProbe() },
                title = "Live STUN / TURN Diagnostic Gauge",
                buttonTestTag = "admin_run_stun_turn_probe_button"
            )
        }
    }
}

@Composable
private fun TroubleshootingCardItem(
    card: ConnectionTroubleshootingCardModel,
    onAction: (TroubleshootingActionType) -> Unit
) {
    val amberAccent = Color(0xFFFBBF24)
    val accentColor = when (card.severity) {
        TroubleshootingSeverity.CRITICAL -> MaterialTheme.colorScheme.error
        TroubleshootingSeverity.WARNING -> amberAccent
        TroubleshootingSeverity.OK -> EmeraldMint
    }
    val severityLabel = when (card.severity) {
        TroubleshootingSeverity.CRITICAL -> "Action Required"
        TroubleshootingSeverity.WARNING -> "Recommended Fix"
        TroubleshootingSeverity.OK -> "Healthy"
    }
    val severityIcon = when (card.severity) {
        TroubleshootingSeverity.CRITICAL -> Icons.Filled.ErrorOutline
        TroubleshootingSeverity.WARNING -> Icons.Filled.WarningAmber
        TroubleshootingSeverity.OK -> Icons.Filled.CheckCircle
    }

    Surface(
        color = accentColor.copy(alpha = 0.10f),
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, accentColor.copy(alpha = 0.45f)),
        modifier = Modifier
            .fillMaxWidth()
            .testTag("admin_troubleshooting_card_${card.id}")
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(
                        imageVector = severityIcon,
                        contentDescription = severityLabel,
                        tint = accentColor,
                        modifier = Modifier.size(16.dp)
                    )
                    Text(
                        text = card.title,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
                Surface(
                    color = accentColor.copy(alpha = 0.18f),
                    shape = RoundedCornerShape(999.dp)
                ) {
                    Text(
                        text = severityLabel,
                        style = MaterialTheme.typography.labelSmall,
                        color = accentColor,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                    )
                }
            }

            Text(
                text = card.summary,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            val actionLabel = card.actionLabel
            val actionType = card.actionType
            if (actionLabel != null && actionType != null) {
                FilledTonalButton(
                    onClick = { onAction(actionType) },
                    colors = ButtonDefaults.filledTonalButtonColors(
                        containerColor = accentColor.copy(alpha = 0.22f),
                        contentColor = MaterialTheme.colorScheme.onSurface
                    ),
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("admin_troubleshooting_action_${card.id}")
                ) {
                    Text(
                        text = actionLabel,
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }
    }
}

@Composable
private fun TurnReadinessCheckRow(
    label: String,
    passed: Boolean
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Icon(
            imageVector = if (passed) Icons.Filled.CheckCircle else Icons.Filled.RadioButtonUnchecked,
            contentDescription = null,
            tint = if (passed) EmeraldMint else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(15.dp)
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = if (passed) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}
