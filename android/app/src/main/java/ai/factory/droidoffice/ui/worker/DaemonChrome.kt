package ai.factory.droidoffice.ui.worker

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ai.factory.droidoffice.core.Availability
import ai.factory.droidoffice.core.DaemonBackgroundProcess
import ai.factory.droidoffice.core.DaemonContextUsage
import ai.factory.droidoffice.core.DaemonMcpSummary
import ai.factory.droidoffice.core.DaemonQueueState
import ai.factory.droidoffice.core.DroidQueue
import ai.factory.droidoffice.core.Effort
import ai.factory.droidoffice.core.EffortDial
import ai.factory.droidoffice.core.ModelAvailability
import ai.factory.droidoffice.core.ModelBrand
import ai.factory.droidoffice.core.ModelSearch
import ai.factory.droidoffice.core.Models
import ai.factory.droidoffice.core.Tags
import ai.factory.droidoffice.core.ThreadQueue
import ai.factory.droidoffice.core.ToolCards
import ai.factory.droidoffice.core.WorkerInfo
import ai.factory.droidoffice.core.WorkerRuntime
import ai.factory.droidoffice.core.Workers
import ai.factory.droidoffice.net.ModelCatalogue
import ai.factory.droidoffice.net.ModelOption
import ai.factory.droidoffice.net.nameOf
import ai.factory.droidoffice.ui.LocalGraph
import ai.factory.droidoffice.ui.components.BrandLogo
import ai.factory.droidoffice.ui.components.Chip
import ai.factory.droidoffice.ui.components.EffortDialMark
import ai.factory.droidoffice.ui.components.Eyebrow
import ai.factory.droidoffice.ui.components.ModelLogo
import ai.factory.droidoffice.ui.components.Spinner
import ai.factory.droidoffice.ui.components.WorkerModelLogo
import ai.factory.droidoffice.ui.components.tagged
import ai.factory.droidoffice.ui.home.rememberNow
import ai.factory.droidoffice.ui.theme.LocalOfficeType
import ai.factory.droidoffice.ui.theme.Palette
import ai.factory.droidoffice.ui.theme.ThreadPalette
import kotlinx.coroutines.launch

/** Maps a daemon's authoritative [DaemonQueueState] into [ThreadQueue.Panel] for [ComposerQueue]. */
internal fun daemonQueueToPanel(queue: DaemonQueueState?): ThreadQueue.Panel {
    if (queue == null) return ThreadQueue.Panel.EMPTY
    val steering = queue.steering.mapIndexed { idx, item ->
        ThreadQueue.Panel.Item(
            key = "daemon:${item.requestId}",
            group = DroidQueue.Group.Steering,
            index = idx,
            text = item.text,
            hasImage = false,
            preview = false,
            more = 0,
        )
    }
    val queued = queue.queued.mapIndexed { idx, item ->
        ThreadQueue.Panel.Item(
            key = "daemon:${item.requestId}",
            group = DroidQueue.Group.Queued,
            index = idx,
            text = item.text,
            hasImage = false,
            preview = false,
            more = 0,
        )
    }
    return ThreadQueue.Panel(steering = steering, queued = queued)
}

/**
 * Native daemon Thread control bar: model picker, reasoning effort picker, Auto/Spec mode toggle,
 * live context meter, MCP servers & skills pill, and background process monitor.
 */
@Composable
internal fun DaemonControlBar(
    worker: WorkerInfo,
    catalogue: ModelCatalogue?,
    context: DaemonContextUsage?,
    mcpSummary: DaemonMcpSummary?,
    bgProcesses: List<DaemonBackgroundProcess>,
    specMode: Boolean,
    connected: Boolean,
    onOpenModel: () -> Unit,
    onOpenEffort: () -> Unit,
    onToggleSpecMode: () -> Unit,
    onOpenContext: () -> Unit,
    onOpenMcp: () -> Unit,
    onKillBg: (String) -> Unit,
) {
    val luminous = Palette.artwork?.luminous
    val accent = luminous?.hi ?: Palette.Accent
    val modelId = Workers.modelId(worker)
    val modelName = modelId?.let { Models.plainName(catalogue.nameOf(it)) } ?: "Model"
    val effort = Workers.effort(worker)
    var bgOpen by remember(worker.id) { mutableStateOf(false) }

    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 10.dp, vertical = 5.dp),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            DaemonPill(
                tag = Tags.Worker.THREAD_MODEL,
                enabled = connected && !worker.isHandingOff,
                active = false,
                luminous = luminous,
                onClick = onOpenModel,
            ) {
                WorkerModelLogo(worker, catalogue, modifier = Modifier.size(13.dp), behind = Palette.Bg)
                Text(
                    modelName,
                    style = MaterialTheme.typography.labelSmall.copy(color = ThreadPalette.Text),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            DaemonPill(
                tag = Tags.Worker.THREAD_EFFORT,
                enabled = connected && !worker.isHandingOff,
                active = false,
                luminous = luminous,
                onClick = onOpenEffort,
            ) {
                if (effort != null) {
                    EffortDialMark(effort, height = 10.dp)
                }
                Text(
                    effort?.let { EffortDial.label(it).removeSuffix(" effort") } ?: "Effort",
                    style = MaterialTheme.typography.labelSmall.copy(color = ThreadPalette.TextSecondary),
                    maxLines = 1,
                )
            }

            DaemonPill(
                tag = Tags.Worker.THREAD_SPEC_MODE,
                enabled = connected && !worker.isHandingOff,
                active = specMode,
                luminous = luminous,
                toggleableValue = specMode,
                onClick = onToggleSpecMode,
            ) {
                Box(
                    Modifier
                        .size(6.dp)
                        .clip(CircleShape)
                        .background(if (specMode) accent else ThreadPalette.Success),
                )
                Text(
                    if (specMode) "Spec" else "Auto",
                    style = MaterialTheme.typography.labelSmall.copy(
                        color = if (specMode) accent else ThreadPalette.TextSecondary,
                        fontWeight = if (specMode) FontWeight.SemiBold else FontWeight.Medium,
                    ),
                    maxLines = 1,
                )
            }

            val pct = context?.takeIf { it.contextBudget > 0 }?.let { ToolCards.contextPercent(it.usedTokens, it.contextBudget) }
            val ctxTone = when {
                pct == null -> ThreadPalette.TextSecondary
                pct >= 95 -> ThreadPalette.Danger
                pct >= 80 -> ThreadPalette.Warning
                else -> ThreadPalette.TextSecondary
            }
            DaemonPill(
                tag = Tags.Worker.THREAD_CONTEXT,
                enabled = connected,
                active = pct != null && pct >= 80,
                luminous = luminous,
                accentOverride = if (pct != null && pct >= 80) ctxTone else null,
                onClick = onOpenContext,
            ) {
                val label = if (context != null && context.contextBudget > 0) {
                    "${ToolCards.formatTokenCount(context.usedTokens)}/${ToolCards.formatTokenCount(context.contextBudget)} · ${pct}%"
                } else {
                    "Context"
                }
                Text(
                    label,
                    style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, color = ctxTone),
                    maxLines = 1,
                )
            }

            val mcpNeedsAttention = (mcpSummary?.needsAuth ?: 0) > 0 || (mcpSummary?.failing ?: 0) > 0
            val mcpDot = when {
                (mcpSummary?.failing ?: 0) > 0 -> ThreadPalette.Danger
                (mcpSummary?.needsAuth ?: 0) > 0 -> ThreadPalette.Warning
                (mcpSummary?.connected ?: 0) > 0 -> ThreadPalette.Success
                else -> null
            }
            DaemonPill(
                tag = Tags.Worker.THREAD_MCP,
                enabled = connected,
                active = mcpNeedsAttention,
                luminous = luminous,
                accentOverride = if (mcpNeedsAttention) mcpDot else null,
                onClick = onOpenMcp,
            ) {
                Icon(ToolIcons.Plug, null, Modifier.size(12.dp), tint = if (mcpNeedsAttention && mcpDot != null) mcpDot else ThreadPalette.TextSecondary)
                Text(
                    if (mcpSummary != null) "MCP · ${mcpSummary.connected}" else "MCP",
                    style = MaterialTheme.typography.labelSmall.copy(
                        color = if (mcpNeedsAttention && mcpDot != null) mcpDot else ThreadPalette.TextSecondary,
                    ),
                    maxLines = 1,
                )
                if (mcpDot != null) {
                    Box(Modifier.size(6.dp).clip(CircleShape).background(mcpDot))
                }
            }

            if (bgProcesses.isNotEmpty()) {
                DaemonPill(
                    tag = Tags.Worker.THREAD_BG_PROCS,
                    enabled = true,
                    active = bgOpen,
                    luminous = luminous,
                    onClick = { bgOpen = !bgOpen },
                ) {
                    Spinner(Modifier.size(10.dp), accent)
                    Text(
                        "${bgProcesses.size} bg",
                        style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, color = accent),
                        maxLines = 1,
                    )
                }
            }
        }

        AnimatedVisibility(visible = bgOpen && bgProcesses.isNotEmpty()) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp)
                    .luminousSurfaceCard(luminous, cornerRadius = if (luminous != null) 12.dp else 6.dp)
                    .tagged(Tags.Worker.THREAD_BG_LIST)
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Eyebrow("Background processes (${bgProcesses.size})")
                for (proc in bgProcesses) {
                    Row(
                        Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(
                            Modifier
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(ThreadPalette.Success),
                        )
                        Column(Modifier.weight(1f)) {
                            Text(
                                proc.command.ifBlank { proc.id },
                                style = LocalOfficeType.current.monoBody.copy(fontSize = 11.5.sp, color = ThreadPalette.Text),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                proc.pid?.let { "running · pid $it" } ?: "running",
                                style = LocalOfficeType.current.monoBody.copy(fontSize = 10.sp, color = ThreadPalette.TextTertiary),
                                maxLines = 1,
                            )
                        }
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(ThreadPalette.Danger.copy(alpha = 0.14f))
                                .border(1.dp, ThreadPalette.Danger.copy(alpha = 0.34f), RoundedCornerShape(6.dp))
                                .clickable(enabled = connected, role = Role.Button, onClickLabel = "Stop ${proc.command}") { onKillBg(proc.id) }
                                .tagged(Tags.Worker.bgKill(proc.id))
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        ) {
                            Text(
                                "Stop",
                                style = MaterialTheme.typography.labelSmall.copy(
                                    color = if (connected) ThreadPalette.Danger else ThreadPalette.TextTertiary,
                                    fontWeight = FontWeight.SemiBold,
                                ),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DaemonPill(
    tag: String,
    enabled: Boolean,
    active: Boolean,
    luminous: ai.factory.droidoffice.ui.theme.artwork.LuminousComposerPalette?,
    accentOverride: Color? = null,
    toggleableValue: Boolean? = null,
    onClick: () -> Unit,
    content: @Composable () -> Unit,
) {
    val accent = accentOverride ?: luminous?.hi ?: Palette.Accent
    val shape = RoundedCornerShape(if (luminous != null) 999.dp else 6.dp)
    val bg = when {
        active -> accent.copy(alpha = if (luminous != null) 0.16f else 0.12f)
        luminous != null -> luminous.surface.copy(alpha = 0.78f)
        else -> ThreadPalette.Surface
    }
    val border = when {
        active -> accent.copy(alpha = 0.45f)
        luminous != null -> luminous.hi.copy(alpha = 0.20f)
        else -> ThreadPalette.BorderStrong
    }
    val interaction = if (toggleableValue != null) {
        Modifier.toggleable(value = toggleableValue, enabled = enabled, role = Role.Switch) { onClick() }
    } else {
        Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick)
    }
    Row(
        Modifier
            .clip(shape)
            .background(bg)
            .border(1.dp, border, shape)
            .then(interaction)
            .tagged(tag)
            .heightIn(min = 28.dp)
            .padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        content()
    }
}

/** Inline progress strip shown while a worker is handing off between Daemon and Raw TTY. */
@Composable
internal fun DaemonHandoffBar(runtime: String) {
    val luminous = Palette.artwork?.luminous
    val accent = luminous?.hi ?: Palette.Accent
    val label = if (runtime == WorkerRuntime.HANDING_OFF_TO_PTY) "Switching to Raw TTY…" else "Switching to Native Thread…"
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 6.dp)
            .luminousSurfaceCard(luminous, cornerRadius = if (luminous != null) 14.dp else 6.dp)
            .tagged(Tags.Worker.THREAD_HANDOFF_BAR)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Spinner(Modifier.size(14.dp), accent)
        Text(label, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text, fontWeight = FontWeight.Medium))
    }
}

/** Confirmation dialog for switching a worker between Native Thread (daemon) and Raw TTY (PTY). */
@Composable
internal fun DaemonHandoffDialog(
    targetRuntime: String,
    busy: Boolean,
    error: String?,
    submitting: Boolean,
    onConfirm: (interrupt: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val toPty = targetRuntime == WorkerRuntime.PTY
    val luminous = Palette.artwork?.luminous
    val accent = luminous?.hi ?: Palette.Accent
    AlertDialog(
        onDismissRequest = { if (!submitting) onDismiss() },
        containerColor = luminousSheetContainer(luminous),
        titleContentColor = ThreadPalette.Text,
        textContentColor = ThreadPalette.TextSecondary,
        title = {
            Text(
                when {
                    busy -> "Worker is mid-turn"
                    toPty -> "Switch to Raw TTY?"
                    else -> "Switch to Native Thread?"
                },
            )
        },
        text = {
            Column(Modifier.fillMaxWidth().tagged(Tags.Worker.THREAD_HANDOFF_DIALOG), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    when {
                        busy -> "This worker is currently running a turn. Interrupt the active turn and switch runtime now?"
                        toPty -> "This worker will hand off its session to a live terminal PTY. You can switch back to Native Thread anytime."
                        else -> "This worker will hand off its session to the native daemon runtime for live prompts, context metering, and structured rewind."
                    },
                    style = MaterialTheme.typography.bodyMedium,
                )
                error?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Danger))
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onConfirm(busy) },
                enabled = !submitting,
                modifier = Modifier.tagged(Tags.Worker.THREAD_HANDOFF_CONFIRM),
            ) {
                Text(
                    when {
                        submitting -> "Switching…"
                        busy -> "Interrupt & Switch"
                        toPty -> "Switch to Raw TTY"
                        else -> "Switch to Native"
                    },
                    color = if (busy) ThreadPalette.Warning else accent,
                )
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                enabled = !submitting,
                modifier = Modifier.tagged(Tags.Worker.THREAD_HANDOFF_CANCEL),
            ) {
                Text("Cancel", color = ThreadPalette.TextSecondary)
            }
        },
    )
}

/** Luminous reasoning effort picker sheet for daemon workers. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DaemonEffortSheet(
    current: Effort?,
    onPick: (Effort) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val luminous = Palette.artwork?.luminous
    val accent = luminous?.hi ?: Palette.Accent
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
                .tagged(Tags.Worker.EFFORT_SHEET)
                .padding(horizontal = 20.dp, vertical = 8.dp)
                .padding(bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Eyebrow("Reasoning effort")
            for (e in Effort.entries) {
                val selected = e == current
                val shape = RoundedCornerShape(if (luminous != null) 12.dp else 6.dp)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(shape)
                        .background(if (selected) accent.copy(alpha = 0.14f) else ThreadPalette.SurfaceRaised)
                        .border(1.dp, if (selected) accent.copy(alpha = 0.5f) else ThreadPalette.Border, shape)
                        .selectable(selected = selected, role = Role.RadioButton) { onPick(e) }
                        .tagged(Tags.Worker.threadEffortOption(e.wire))
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    EffortDialMark(e, height = 14.dp)
                    Text(
                        EffortDial.label(e),
                        style = MaterialTheme.typography.bodyMedium.copy(
                            color = ThreadPalette.Text,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                        ),
                        modifier = Modifier.weight(1f),
                    )
                    if (selected) Icon(Icons.Default.Check, "Selected", Modifier.size(16.dp), tint = accent)
                }
            }
        }
    }
}

/** Searchable full-screen model picker dialog for changing a daemon worker's active model. */
@Composable
internal fun DaemonModelPickerDialog(
    catalogue: ModelCatalogue,
    selected: String?,
    availability: Map<String, ModelAvailability>,
    onPick: (ModelOption) -> Unit,
    onDismiss: () -> Unit,
) {
    val graph = LocalGraph.current
    val stored by graph.store.snapshot.collectAsStateWithLifecycle()
    val hidden by graph.connection.hiddenModels.collectAsStateWithLifecycle()
    val hideNative by graph.connection.hideNativeModels.collectAsStateWithLifecycle()
    val coroutine = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var scope by rememberSaveable { mutableStateOf("") }
    val now = rememberNow(30_000)

    fun ModelOption.toSearch() = ModelSearch.Model(
        id,
        displayName.ifBlank { Models.displayName(id) },
        custom,
        legacy,
        provider,
        if (custom) null else tokenMultiplier,
        listOfNotNull(promo, "no images".takeIf { noImages }),
    )

    val models = remember(catalogue, hidden, hideNative) {
        ModelSearch.visible(catalogue.models.map { it.toSearch() }, hidden, hideNative)
    }
    val recent = stored.settings.recentModels.filter { !Availability.cannotRun(availability[it]) }
    val sections = remember(models, query, scope, recent) { ModelSearch.sections(models, query, scope, recent) }
    val listState = rememberLazyListState()
    LaunchedEffect(query, scope) { listState.scrollToItem(0) }

    fun choose(option: ModelOption) {
        if ((hideNative && !option.custom) || option.id in hidden) return
        if (Availability.cannotRun(availability[option.id])) return
        coroutine.launch { graph.store.settings { it.copy(recentModels = ModelSearch.recent(it.recentModels, option.id)) } }
        onPick(option)
    }

    Dialog(onDismissRequest = onDismiss, properties = workerDialogProperties()) {
        Column(
            Modifier
                .fillMaxSize()
                .background(Palette.Bg)
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .tagged(Tags.Hire.MODEL_SHEET),
        ) {
            Row(
                Modifier.fillMaxWidth().padding(start = 6.dp, end = 20.dp, top = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onDismiss, modifier = Modifier.tagged(Tags.Hire.MODEL_CLOSE)) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = Palette.Text)
                }
                Spacer(Modifier.width(4.dp))
                Text("Model", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                Text("${models.size} models", style = MaterialTheme.typography.bodySmall)
            }
            OutlinedTextField(
                query,
                { query = it },
                Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp).tagged(Tags.Hire.MODEL_SEARCH),
                placeholder = { Text("Search models, providers…") },
                singleLine = true,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Palette.Accent,
                    unfocusedBorderColor = Palette.BorderStrong,
                    cursorColor = Palette.Accent,
                ),
            )
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Chip("All · ${models.size}", scope.isEmpty(), { scope = "" }, Modifier.tagged(Tags.Hire.modelScope("All")))
                ModelSearch.scopes(models).forEach { group ->
                    val brand = ModelBrand.provider(group.name)
                    Chip(
                        "${group.name} · ${group.count}",
                        scope == group.name,
                        { scope = group.name },
                        Modifier.tagged(Tags.Hire.modelScope(group.name)),
                        leading = brand?.let {
                            { BrandLogo(it, Modifier.size(15.dp), monoTint = if (scope == group.name) Palette.Bg else Palette.TextSecondary) }
                        },
                    )
                }
            }
            LazyColumn(Modifier.fillMaxWidth().weight(1f), state = listState, contentPadding = PaddingValues(bottom = 16.dp)) {
                sections.forEach { section ->
                    item(key = section.key) {
                        Row(
                            Modifier.padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            ModelBrand.provider(section.label)?.let { BrandLogo(it, Modifier.size(16.dp)) }
                            Eyebrow("${section.label}${if (section.flat) "" else " · ${section.models.size}"}")
                        }
                    }
                    items(section.models, key = { "${section.key}:${it.id}" }) { model ->
                        val on = model.id == selected
                        val refusal = Availability.reason(availability[model.id], now)
                        val note = Availability.note(availability[model.id], now)
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .selectable(on, enabled = refusal == null) {
                                    catalogue.models.find { it.id == model.id }?.let(::choose)
                                }
                                .tagged(Tags.Hire.model(model.id))
                                .background(if (on) Palette.AccentMuted else Color.Transparent)
                                .padding(horizontal = 20.dp, vertical = 11.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            ModelLogo(model.id, model.title, model.provider, Modifier.size(24.dp))
                            Column(Modifier.weight(1f)) {
                                val highlighted = buildAnnotatedString {
                                    append(model.title)
                                    ModelSearch.highlights(model.title, query).forEach { (from, to) ->
                                        addStyle(SpanStyle(color = Palette.Accent), from, to)
                                    }
                                }
                                Text(
                                    highlighted,
                                    style = MaterialTheme.typography.bodyLarge,
                                    color = if (refusal != null) Palette.TextTertiary else Palette.Text,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                val line = refusal ?: note ?: (model.tags + if (section.flat) listOf(model.group) else emptyList()).joinToString(" · ").ifBlank { model.id }
                                Text(
                                    line,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = if (refusal != null) Palette.Warning else Palette.TextSecondary,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.tagged(Tags.Hire.modelWhy(model.id)),
                                )
                            }
                            if (on) Icon(Icons.Default.Check, "Selected", Modifier.size(18.dp), tint = Palette.Accent)
                        }
                    }
                }
            }
        }
    }
}
