package ai.factory.droidoffice.ui.worker

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.factory.droidoffice.core.DaemonContextBreakdown
import ai.factory.droidoffice.core.DaemonContextUsage
import ai.factory.droidoffice.core.Tags
import ai.factory.droidoffice.core.ToolCards
import ai.factory.droidoffice.session.DaemonWorkerState
import ai.factory.droidoffice.ui.components.Eyebrow
import ai.factory.droidoffice.ui.components.Spinner
import ai.factory.droidoffice.ui.components.tagged
import ai.factory.droidoffice.ui.theme.LocalOfficeType
import ai.factory.droidoffice.ui.theme.Palette
import ai.factory.droidoffice.ui.theme.ThreadPalette
import ai.factory.droidoffice.ui.theme.artwork.LuminousComposerPalette

/**
 * Context window breakdown and manual compaction bottom sheet for daemon-hosted workers.
 * Styled with [LuminousComposerPalette] across all 8 artwork themes and clean OG surfaces otherwise.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ThreadContextSheet(
    workerId: String,
    usage: DaemonContextUsage?,
    daemonState: DaemonWorkerState,
    connected: Boolean,
    onRefresh: () -> Unit,
    onCompact: (customInstructions: String?) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val luminous = Palette.artwork?.luminous
    var instructions by remember(workerId) { mutableStateOf("") }

    LaunchedEffect(workerId) { onRefresh() }

    val breakdown = daemonState.contextBreakdown
    val usedTokens = breakdown?.usedTokens ?: usage?.usedTokens ?: 0L
    val contextBudget = breakdown?.contextBudget ?: usage?.contextBudget ?: 0L
    val freeTokens = breakdown?.freeTokens ?: usage?.freeTokens ?: (contextBudget - usedTokens).coerceAtLeast(0L)
    val pct = ToolCards.contextPercent(usedTokens, contextBudget)
    val meterColor = when {
        pct >= 90 -> Palette.Danger
        pct >= 70 -> Palette.Warning
        else -> luminous?.hi ?: Palette.Accent
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = luminousSheetContainer(luminous),
        shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp),
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .tagged(Tags.Worker.CONTEXT_SHEET)
                .padding(horizontal = 20.dp, vertical = 8.dp)
                .padding(bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Eyebrow("Context window")
                    Text(
                        breakdown?.modelDisplayName?.takeIf { it.isNotBlank() }
                            ?: breakdown?.modelId?.takeIf { it.isNotBlank() }
                            ?: usage?.modelId?.takeIf { it.isNotBlank() }
                            ?: "Session usage",
                        style = MaterialTheme.typography.titleMedium.copy(color = ThreadPalette.Text),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (daemonState.contextLoading) {
                    Spinner(Modifier.size(16.dp), meterColor)
                } else {
                    Text(
                        "$pct%",
                        style = LocalOfficeType.current.monoBody.copy(
                            fontSize = 18.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = meterColor,
                        ),
                    )
                }
            }

            // Token budget meter + segmented category bar
            Column(
                Modifier
                    .fillMaxWidth()
                    .luminousSurfaceCard(luminous, cornerRadius = 14.dp, emphasized = pct >= 70, accentOverride = if (pct >= 70) meterColor else null)
                    .padding(14.dp)
                    .tagged(Tags.Worker.CONTEXT_METER),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "${ToolCards.formatTokenCount(usedTokens)} / ${ToolCards.formatTokenCount(contextBudget)} tokens",
                        style = LocalOfficeType.current.monoBody.copy(fontSize = 12.5.sp, color = ThreadPalette.Text),
                    )
                    Text(
                        "${ToolCards.formatTokenCount(freeTokens)} free",
                        style = LocalOfficeType.current.monoBody.copy(fontSize = 11.5.sp, color = ThreadPalette.TextSecondary),
                    )
                }
                SegmentedContextBar(breakdown, usedTokens, contextBudget, meterColor, luminous)
                if (breakdown != null && breakdown.categories.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        breakdown.categories.forEachIndexed { idx, cat ->
                            val dotColor = categoryColor(cat.colorKey, idx, luminous)
                            val catPct = if (contextBudget > 0) ((cat.tokens * 100L) / contextBudget).toInt() else 0
                            Row(
                                Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Box(Modifier.size(8.dp).clip(CircleShape).background(dotColor))
                                Text(
                                    cat.name,
                                    style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text),
                                    modifier = Modifier.weight(1f),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    "${ToolCards.formatTokenCount(cat.tokens)} ($catPct%)",
                                    style = LocalOfficeType.current.monoBody.copy(fontSize = 11.5.sp, color = ThreadPalette.TextSecondary),
                                )
                            }
                        }
                    }
                }
            }

            daemonState.contextError?.let { err ->
                Text(err, style = MaterialTheme.typography.bodySmall.copy(color = Palette.Danger))
            }

            // MCP / Skills / Droids token tables
            if (breakdown != null) {
                if (breakdown.mcpServers.isNotEmpty()) {
                    TokenBreakdownTable(
                        title = "MCP servers (${breakdown.mcpServers.size})",
                        rows = breakdown.mcpServers.map {
                            val label = if (ToolCards.isOfficeMcpServer(it.name)) "Droid Office" else it.name
                            Triple(label, "${it.toolCount} tools", ToolCards.formatTokenCount(it.tokens))
                        },
                        luminous = luminous,
                    )
                }
                if (breakdown.skills.isNotEmpty()) {
                    TokenBreakdownTable(
                        title = "Skills (${breakdown.skills.size})",
                        rows = breakdown.skills.map { Triple(it.name, it.location, ToolCards.formatTokenCount(it.tokens)) },
                        luminous = luminous,
                    )
                }
                if (breakdown.droids.isNotEmpty()) {
                    TokenBreakdownTable(
                        title = "Custom droids (${breakdown.droids.size})",
                        rows = breakdown.droids.map { Triple(it.name, it.location, ToolCards.formatTokenCount(it.tokens)) },
                        luminous = luminous,
                    )
                }
            }

            // Compact session section
            Column(
                Modifier
                    .fillMaxWidth()
                    .luminousSurfaceCard(luminous, cornerRadius = 14.dp)
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Eyebrow("Compact conversation")
                Text(
                    "Summarize older turns to reclaim context window space without losing active instructions.",
                    style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary),
                )
                OutlinedTextField(
                    value = instructions,
                    onValueChange = { instructions = it },
                    enabled = connected && !daemonState.compacting,
                    maxLines = 3,
                    placeholder = { Text("Optional compaction instructions (e.g. keep API details)…", style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextTertiary)) },
                    textStyle = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = luminous?.hi ?: Palette.Accent,
                        unfocusedBorderColor = luminous?.hi?.copy(alpha = 0.22f) ?: ThreadPalette.BorderStrong,
                        focusedTextColor = ThreadPalette.Text,
                        unfocusedTextColor = ThreadPalette.Text,
                        cursorColor = luminous?.hi ?: Palette.Accent,
                    ),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth().tagged(Tags.Worker.CONTEXT_COMPACT_INPUT),
                )
                val buttonShape = RoundedCornerShape(if (luminous != null) 999.dp else 8.dp)
                val ready = connected && !daemonState.compacting
                val ink = luminousPrimaryInk(luminous)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(buttonShape)
                        .then(
                            if (ready) Modifier.background(luminousPrimaryBrush(luminous))
                            else Modifier.background(ThreadPalette.SurfaceHigh),
                        )
                        .clickable(enabled = ready, role = Role.Button) {
                            onCompact(instructions.trim().takeIf { it.isNotEmpty() })
                        }
                        .tagged(Tags.Worker.CONTEXT_COMPACT_BUTTON)
                        .heightIn(min = 42.dp)
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center,
                ) {
                    if (daemonState.compacting) {
                        Spinner(Modifier.size(14.dp), ink)
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(
                        if (daemonState.compacting) "Compacting…" else "Compact session",
                        style = MaterialTheme.typography.labelLarge.copy(
                            fontWeight = FontWeight.SemiBold,
                            color = if (ready) ink else ThreadPalette.TextTertiary,
                        ),
                    )
                }
            }
        }
    }
}

@Composable
private fun SegmentedContextBar(
    breakdown: DaemonContextBreakdown?,
    usedTokens: Long,
    budget: Long,
    fallbackColor: Color,
    luminous: LuminousComposerPalette?,
) {
    val barShape = RoundedCornerShape(999.dp)
    val trackBg = if (luminous != null) luminous.surface.copy(alpha = 0.7f) else ThreadPalette.Bg
    Row(
        Modifier
            .fillMaxWidth()
            .height(10.dp)
            .clip(barShape)
            .background(trackBg)
            .border(1.dp, luminous?.hi?.copy(alpha = 0.16f) ?: ThreadPalette.Border, barShape),
    ) {
        if (budget <= 0L) return@Row
        val cats = breakdown?.categories.orEmpty().filter { it.tokens > 0 && !it.name.equals("Free", ignoreCase = true) }
        if (cats.isNotEmpty()) {
            val totalUsed = cats.sumOf { it.tokens }.coerceAtMost(budget)
            cats.forEachIndexed { idx, cat ->
                val weight = (cat.tokens.toFloat() / budget.toFloat()).coerceIn(0.005f, 1f)
                Box(Modifier.weight(weight).fillMaxHeight().background(categoryColor(cat.colorKey, idx, luminous)))
            }
            val freeWeight = ((budget - totalUsed).coerceAtLeast(0L).toFloat() / budget.toFloat())
            if (freeWeight > 0.005f) Spacer(Modifier.weight(freeWeight))
        } else if (usedTokens > 0L) {
            val usedFrac = (usedTokens.toFloat() / budget.toFloat()).coerceIn(0.01f, 1f)
            Box(Modifier.weight(usedFrac).fillMaxHeight().background(fallbackColor))
            if (1f - usedFrac > 0.005f) Spacer(Modifier.weight(1f - usedFrac))
        }
    }
}

@Composable
private fun TokenBreakdownTable(
    title: String,
    rows: List<Triple<String, String, String>>,
    luminous: LuminousComposerPalette?,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .luminousSurfaceCard(luminous, cornerRadius = 14.dp)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Eyebrow(title)
        for ((name, meta, tokens) in rows) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    name,
                    style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text, fontWeight = FontWeight.Medium),
                    modifier = Modifier.weight(1f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (meta.isNotBlank()) {
                    Text(
                        meta,
                        style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, color = ThreadPalette.TextTertiary),
                        maxLines = 1,
                    )
                }
                Text(
                    tokens,
                    style = LocalOfficeType.current.monoBody.copy(fontSize = 11.5.sp, color = ThreadPalette.TextSecondary),
                )
            }
        }
    }
}

private fun categoryColor(colorKey: String?, index: Int, luminous: LuminousComposerPalette?): Color = when (colorKey?.lowercase()) {
    "system", "system_prompt", "systemprompt" -> luminous?.core ?: Palette.Accent
    "tools", "system_tools", "systemtools" -> Palette.Info
    "mcp", "mcp_tools", "mcptools" -> luminous?.accent2 ?: Color(0xFFB689EF)
    "user_info", "userinfo" -> Color(0xFFF59E0B)
    "agents_md", "agentsmd" -> if (luminous != null) Color(0xFFA3E635) else Color(0xFF2DD4BF)
    "custom_agents", "customagents" -> Color(0xFFFB7185)
    "messages", "conversation" -> Palette.Success
    "skills" -> Palette.Warning
    "free" -> Color.Transparent
    else -> listOf(
        luminous?.core ?: Palette.Accent,
        Palette.Info,
        Palette.Success,
        luminous?.accent2 ?: Color(0xFFB689EF),
        Palette.Warning,
    )[index % 5]
}
