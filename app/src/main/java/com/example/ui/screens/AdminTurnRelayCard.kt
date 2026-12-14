package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudDone
import androidx.compose.material.icons.filled.Public
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.example.calls.WebRtcIceConfig
import com.example.data.PublicAppConfig
import com.example.ui.theme.EmeraldMint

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

    val isConfigured = remember(publicAppConfig) {
        WebRtcIceConfig.hasRelayServer(publicAppConfig?.toTurnRelayConfig())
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
        }
    }
}
