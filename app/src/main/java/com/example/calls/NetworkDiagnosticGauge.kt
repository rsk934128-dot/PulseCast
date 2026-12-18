package com.example.calls

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.NetworkCheck
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.ui.theme.EmeraldMint
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

fun latencyGaugeFraction(rttMs: Int?): Float {
    if (rttMs == null) return 0f
    return (rttMs.toFloat() / 500f).coerceIn(0.04f, 1f)
}

fun packetLossGaugeFraction(packetLossPct: Double?): Float {
    if (packetLossPct == null) return 0f
    if (packetLossPct <= 0.0) return 0.03f
    return (packetLossPct.toFloat() / 10f).coerceIn(0.04f, 1f)
}

fun latencyThresholdColor(rttMs: Int?): Color = when {
    rttMs == null -> Color(0xFF94A3B8)
    rttMs <= 120 -> EmeraldMint
    rttMs <= 250 -> Color(0xFFFBBF24)
    else -> Color(0xFFF87171)
}

fun packetLossThresholdColor(lossPct: Double?): Color = when {
    lossPct == null -> Color(0xFF94A3B8)
    lossPct < 1.5 -> EmeraldMint
    lossPct < 4.5 -> Color(0xFFFBBF24)
    else -> Color(0xFFF87171)
}

@Composable
fun DiagnosticArcGauge(
    fraction: Float,
    valueText: String,
    label: String,
    accentColor: Color,
    modifier: Modifier = Modifier,
    gaugeWidth: Dp = 104.dp,
    gaugeHeight: Dp = 62.dp,
    strokeWidth: Dp = 8.dp,
    textColor: Color = Color.White,
    mutedColor: Color = Color.White.copy(alpha = 0.68f)
) {
    val animatedFraction by animateFloatAsState(
        targetValue = fraction.coerceIn(0f, 1f),
        animationSpec = tween(durationMillis = 360),
        label = "gauge_sweep"
    )

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = modifier
    ) {
        Box(
            contentAlignment = Alignment.BottomCenter,
            modifier = Modifier.size(width = gaugeWidth, height = gaugeHeight)
        ) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val strokePx = strokeWidth.toPx()
                val arcDiameter = (size.width - strokePx).coerceAtMost((size.height - strokePx) * 2f)
                val topLeftX = (size.width - arcDiameter) / 2f
                val topLeftY = size.height - arcDiameter / 2f - strokePx / 2f
                val arcSize = Size(arcDiameter, arcDiameter)

                drawArc(
                    color = textColor.copy(alpha = 0.18f),
                    startAngle = 180f,
                    sweepAngle = 180f,
                    useCenter = false,
                    topLeft = Offset(topLeftX, topLeftY),
                    size = arcSize,
                    style = Stroke(width = strokePx, cap = StrokeCap.Round)
                )

                val sweep = 180f * animatedFraction
                if (sweep > 0.5f) {
                    drawArc(
                        color = accentColor,
                        startAngle = 180f,
                        sweepAngle = sweep,
                        useCenter = false,
                        topLeft = Offset(topLeftX, topLeftY),
                        size = arcSize,
                        style = Stroke(width = strokePx, cap = StrokeCap.Round)
                    )
                    val angleRad = ((180.0 + sweep) * PI / 180.0)
                    val radius = arcDiameter / 2f
                    val cx = topLeftX + radius + (radius * cos(angleRad)).toFloat()
                    val cy = topLeftY + radius + (radius * sin(angleRad)).toFloat()
                    drawCircle(
                        color = Color.White,
                        radius = strokePx * 0.42f,
                        center = Offset(cx, cy)
                    )
                }
            }

            Text(
                text = valueText,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = textColor,
                maxLines = 1,
                modifier = Modifier.padding(bottom = 2.dp)
            )
        }
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            fontSize = 10.sp,
            color = mutedColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
fun DualNetworkMetricGauges(
    rttMs: Int?,
    packetLossPct: Double?,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
    textColor: Color = Color.White,
    mutedColor: Color = Color.White.copy(alpha = 0.68f)
) {
    val gaugeW = if (compact) 84.dp else 112.dp
    val gaugeH = if (compact) 48.dp else 64.dp
    val strokeW = if (compact) 6.5.dp else 8.5.dp

    Row(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceEvenly,
        verticalAlignment = Alignment.CenterVertically
    ) {
        DiagnosticArcGauge(
            fraction = latencyGaugeFraction(rttMs),
            valueText = rttMs?.let { "${it}ms" } ?: "--",
            label = "Latency (0–500ms)",
            accentColor = latencyThresholdColor(rttMs),
            gaugeWidth = gaugeW,
            gaugeHeight = gaugeH,
            strokeWidth = strokeW,
            textColor = textColor,
            mutedColor = mutedColor,
            modifier = Modifier.testTag("latency_diagnostic_gauge")
        )
        DiagnosticArcGauge(
            fraction = packetLossGaugeFraction(packetLossPct),
            valueText = packetLossPct?.let { "${it}%" } ?: "--",
            label = "Packet Loss (0–10%)",
            accentColor = packetLossThresholdColor(packetLossPct),
            gaugeWidth = gaugeW,
            gaugeHeight = gaugeH,
            strokeWidth = strokeW,
            textColor = textColor,
            mutedColor = mutedColor,
            modifier = Modifier.testTag("packet_loss_diagnostic_gauge")
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun StunTurnProbeDiagnosticCard(
    probeState: StunTurnProbeState,
    hasTurnConfigured: Boolean,
    onRunProbe: () -> Unit,
    modifier: Modifier = Modifier,
    title: String = "STUN / TURN Latency & Loss Gauge",
    darkSurface: Boolean = false,
    buttonTestTag: String = "run_stun_turn_probe_button"
) {
    val isRunning = probeState.phase == ProbePhase.GATHERING_ICE ||
        probeState.phase == ProbePhase.PROBING_PACKETS
    val textColor = if (darkSurface) Color.White else MaterialTheme.colorScheme.onSurface
    val mutedColor = if (darkSurface) {
        Color.White.copy(alpha = 0.7f)
    } else {
        MaterialTheme.colorScheme.onSurfaceVariant
    }
    val cardColor = if (darkSurface) {
        Color(0xD90F172A)
    } else {
        MaterialTheme.colorScheme.surface.copy(alpha = 0.85f)
    }

    val tierColor = when (probeState.qualityTier) {
        NetworkQualityTier.EXCELLENT,
        NetworkQualityTier.GOOD -> EmeraldMint
        NetworkQualityTier.FAIR,
        NetworkQualityTier.CONNECTING -> Color(0xFFFBBF24)
        NetworkQualityTier.POOR -> Color(0xFFF87171)
    }

    Surface(
        color = cardColor,
        shape = RoundedCornerShape(18.dp),
        border = BorderStroke(
            width = 1.dp,
            color = if (probeState.phase == ProbePhase.COMPLETED) {
                tierColor.copy(alpha = 0.42f)
            } else {
                MaterialTheme.colorScheme.outlineVariant
            }
        ),
        modifier = modifier
            .fillMaxWidth()
            .testTag("stun_turn_probe_card")
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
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
                        imageVector = Icons.Filled.NetworkCheck,
                        contentDescription = null,
                        tint = if (probeState.phase == ProbePhase.COMPLETED) {
                            tierColor
                        } else {
                            MaterialTheme.colorScheme.primary
                        },
                        modifier = Modifier.size(18.dp)
                    )
                    Text(
                        text = title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = textColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                val badgeText = when (probeState.phase) {
                    ProbePhase.IDLE -> if (hasTurnConfigured) "TURN Ready" else "STUN Only"
                    ProbePhase.GATHERING_ICE -> "Checking ICE"
                    ProbePhase.PROBING_PACKETS -> "${probeState.probesSent}/${probeState.probesTotal}"
                    ProbePhase.COMPLETED -> CallNetworkDiagnosticsEngine.formatQualityLabel(probeState.qualityTier)
                    ProbePhase.FAILED -> "Blocked"
                }
                Surface(
                    color = tierColor.copy(alpha = 0.16f),
                    shape = RoundedCornerShape(999.dp)
                ) {
                    Text(
                        text = badgeText,
                        style = MaterialTheme.typography.labelSmall,
                        color = tierColor,
                        modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
                    )
                }
            }

            DualNetworkMetricGauges(
                rttMs = probeState.avgRttMs ?: probeState.turnGatherMs ?: probeState.stunGatherMs,
                packetLossPct = probeState.packetLossPct,
                textColor = textColor,
                mutedColor = mutedColor
            )

            if (isRunning) {
                val progress = if (probeState.phase == ProbePhase.GATHERING_ICE) {
                    0.2f
                } else {
                    0.25f + 0.75f * (probeState.probesSent.toFloat() / probeState.probesTotal.coerceAtLeast(1))
                }
                LinearProgressIndicator(
                    progress = { progress.coerceIn(0f, 1f) },
                    modifier = Modifier.fillMaxWidth()
                )
            }

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                ProbePathPill(
                    label = if (probeState.stunReachable) {
                        "STUN OK${probeState.stunGatherMs?.let { " · ${it}ms" }.orEmpty()}"
                    } else {
                        "STUN: Pending"
                    },
                    ok = probeState.stunReachable,
                    textColor = textColor,
                    mutedColor = mutedColor
                )
                ProbePathPill(
                    label = if (probeState.turnReachable) {
                        "TURN Relay OK${probeState.turnGatherMs?.let { " · ${it}ms" }.orEmpty()}"
                    } else if (hasTurnConfigured) {
                        "TURN Relay: Checking"
                    } else {
                        "TURN: Not Set"
                    },
                    ok = probeState.turnReachable,
                    textColor = textColor,
                    mutedColor = mutedColor
                )
                if (probeState.jitterMs != null) {
                    ProbePathPill(
                        label = "Jitter ${probeState.jitterMs}ms",
                        ok = probeState.jitterMs <= 30,
                        textColor = textColor,
                        mutedColor = mutedColor
                    )
                }
                if (probeState.minRttMs != null && probeState.maxRttMs != null) {
                    ProbePathPill(
                        label = "Range ${probeState.minRttMs}–${probeState.maxRttMs}ms",
                        ok = probeState.maxRttMs <= 250,
                        textColor = textColor,
                        mutedColor = mutedColor
                    )
                }
            }

            Text(
                text = probeState.statusMessage,
                style = MaterialTheme.typography.bodySmall,
                color = mutedColor,
                modifier = Modifier.testTag("stun_turn_probe_summary")
            )

            FilledTonalButton(
                onClick = onRunProbe,
                enabled = !isRunning,
                colors = ButtonDefaults.filledTonalButtonColors(),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .minimumInteractiveComponentSize()
                    .testTag(buttonTestTag)
            ) {
                Icon(
                    imageVector = Icons.Filled.PlayArrow,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text(
                    text = if (isRunning) {
                        "Testing STUN & TURN…"
                    } else if (probeState.phase == ProbePhase.COMPLETED || probeState.phase == ProbePhase.FAILED) {
                        "Re-run STUN / TURN Test"
                    } else {
                        "Run STUN / TURN Latency Test"
                    }
                )
            }
        }
    }
}

@Composable
private fun ProbePathPill(
    label: String,
    ok: Boolean,
    textColor: Color,
    mutedColor: Color
) {
    Surface(
        color = if (ok) EmeraldMint.copy(alpha = 0.14f) else textColor.copy(alpha = 0.06f),
        shape = RoundedCornerShape(999.dp),
        border = BorderStroke(
            width = 1.dp,
            color = if (ok) EmeraldMint.copy(alpha = 0.4f) else textColor.copy(alpha = 0.14f)
        )
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
        ) {
            Icon(
                imageVector = if (ok) Icons.Filled.CheckCircle else Icons.Filled.Warning,
                contentDescription = null,
                tint = if (ok) EmeraldMint else mutedColor,
                modifier = Modifier.size(13.dp)
            )
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall,
                color = if (ok) textColor else mutedColor,
                maxLines = 1
            )
        }
    }
}
