package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import ai.factory.droidoffice.ui.components.*
import ai.factory.droidoffice.ui.theme.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.snapshots.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.*
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.layout.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

/** The least height of a line the reader can tap. */
internal val ThreadLine = 48.dp
internal val LocalThreadMotion = staticCompositionLocalOf { true }

/** What the rows of one Thread share. Each value is read where it is drawn, so a change redraws only that. */
@Stable internal class ThreadPage(val stage: ThreadStage, val open: SnapshotStateMap<String, Boolean>) {
    var workerName by mutableStateOf("")
    var floorDir by mutableStateOf<String?>(null)
    /** How far this phone's clock is ahead of the office's. */
    var skew by mutableLongStateOf(0L)
    /** Whether clocks run: not while nobody can see them, nor while the office may already know better. */
    var ticking by mutableStateOf(true)
    /** The row the search stands on. */
    var match by mutableStateOf<String?>(null)
    /** What the clock of each turn showed last. */
    val clocks = HashMap<String, Long>()
    var openWorker by mutableStateOf<((String) -> Unit)?>(null)
    var rewind by mutableStateOf<((String) -> Unit)?>(null)
    var quote by mutableStateOf<(String) -> Unit>({})
    /** Opens or closes [key], which is part of the row [row]. */
    fun flip(key: String, isOpen: Boolean, row: String = key) { open[key] = !isOpen; stage.toggled(row, !isOpen) }
}
internal fun Modifier.disclosure(open: Boolean, onToggle: () -> Unit) = this.toggleable(open, role = Role.Button) { onToggle() }.semantics { stateDescription = if (open) "Expanded" else "Collapsed" }
/** A step that belongs to a group, set in under it. */
internal fun Modifier.nested(depth: Int): Modifier = if (depth == 0) this else this.padding(start = 6.dp).drawBehind { drawLine(ThreadPalette.Border, Offset(0f, 0f), Offset(0f, size.height), 1.dp.toPx()) }.padding(start = 12.dp)
@Composable internal fun Chevron(open: Boolean, modifier: Modifier = Modifier) {
    val turn = animateFloatAsState(if (open) 90f else 0f, if (LocalThreadMotion.current) tween(150) else snap(), label = "chevron")
    Icon(OfficeIcons.Chevron, null, modifier.size(12.dp).graphicsLayer { rotationZ = turn.value }, tint = ThreadPalette.TextTertiary)
}

/** The line under a prompt: how long its turn has worked, and the one disclosure for everything the turn did. */
@Composable internal fun TurnRow(t: ThreadItem.Turn, page: ThreadPage) {
    val row = t.row
    val label = if (row.current) row.label else ThreadTurnLine.settled(row.label, page.clocks[row.turnId])
    val rule = ThreadPalette.Border
    val style = toolStyle().copy(color = if (row.outcome == TurnOutcome.Failed) ThreadPalette.Danger else ThreadPalette.TextTertiary, fontFeatureSettings = "tnum")
    val since = row.startedAt?.takeIf { row.current }
    val toggle = if (row.steps == 0) Modifier else Modifier.clip(RoundedCornerShape(4.dp)).disclosure(t.open) { page.flip(row.id, t.open, t.key) }.tagged(Tags.Worker.threadTurnToggle(row.turnId)).semantics { contentDescription = "${if (t.open) "Collapse" else "Expand"} ${if (row.current) "the running turn" else label}" }
    Box(Modifier.fillMaxWidth().tagged(Tags.Worker.threadTurn(row.turnId))) {
        Row(Modifier.fillMaxWidth().then(toggle).heightIn(min = ThreadLine).drawBehind { val y = size.height - 0.5.dp.toPx(); drawLine(rule, Offset(0f, y), Offset(size.width, y), 1.dp.toPx()) }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.tagged(Tags.Worker.threadTurnLabel(row.turnId))) {
                Text(if (since == null) label else "${row.label} for ", style = style, maxLines = 1)
                if (since != null) TurnClock(row.turnId, since, page, style)
            }
            if (row.steps > 0) Chevron(t.open)
            Spacer(Modifier.weight(1f))
            if (row.failed > 0) Text("${row.failed} failed", style = endStyle().copy(color = ThreadPalette.Danger), maxLines = 1, modifier = Modifier.tagged(Tags.Worker.threadTurnFailed(row.turnId)))
        }
    }
}
@Composable private fun TurnClock(turn: String, since: Long, page: ThreadPage, style: TextStyle) {
    fun elapsed() = (workerNowMillis() - page.skew - since).coerceAtLeast(0).also { page.clocks[turn] = it }
    var shown by remember(since) { mutableStateOf(Snapshot.withoutReadObservation { ThreadTurnLine.duration(elapsed()) }) }
    LaunchedEffect(since, page.ticking) { while (page.ticking) { val ms = elapsed(); shown = ThreadTurnLine.duration(ms); delay(1_000 - ms % 1_000) } }
    Text(shown, style = style, maxLines = 1, modifier = Modifier.clearAndSetSemantics { })
}
@Composable internal fun ThoughtRow(t: ThreadItem.Thought, page: ThreadPage) {
    val isOpen = page.open[t.key] == true
    val label = ThreadTurnLine.thought(t.tookMs)
    val style = toolStyle()
    Column(Modifier.fillMaxWidth().tagged(Tags.Worker.threadEntry(t.id)).nested(t.depth)) {
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)).disclosure(isOpen) { page.flip(t.key, isOpen) }.semantics { contentDescription = "${if (isOpen) "Collapse" else "Expand"} $label" }.tagged(Tags.Worker.threadToggle(t.id)).heightIn(min = ThreadLine),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(buildAnnotatedString { append("Thought"); withStyle(SpanStyle(color = ThreadPalette.TextTertiary)) { append(label.removePrefix("Thought")) } }, style = style.copy(color = ThreadPalette.ToolLabel), maxLines = 1)
            Chevron(isOpen)
        }
        Disclosed(isOpen) {
            Box(Modifier.fillMaxWidth().heightIn(max = 300.dp).verticalScroll(rememberScrollState()).padding(start = 12.dp, top = 2.dp, bottom = 6.dp)) { ThreadSelection { Text(t.text, style = style.copy(lineHeight = 20.8.sp, color = ThreadPalette.TextTertiary)) } }
        }
    }
}
/** Several steps under one line. Its steps are rows of their own. */
@Composable internal fun GroupRow(g: ThreadItem.Group, page: ThreadPage) {
    val words = "${g.action} ${g.details}".trim()
    Row(
        Modifier.fillMaxWidth().tagged(if (g.cards) Tags.Worker.threadCardGroup(g.id) else Tags.Worker.threadGroup(g.id)).nested(g.depth).clip(RoundedCornerShape(4.dp)).disclosure(g.open) { page.flip(g.id, g.open, g.key) }
            .tagged(if (g.cards) Tags.Worker.threadCardGroupToggle(g.id) else Tags.Worker.threadGroupToggle(g.id)).semantics { contentDescription = "${if (g.open) "Collapse" else "Expand"} $words" }.heightIn(min = ThreadLine),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (g.office) Icon(OfficeIcons.Building, null, Modifier.size(14.dp), tint = ThreadPalette.TextSecondary)
            if (g.command) Icon(ToolIcons.of(ToolCards.Glyph.Terminal), null, Modifier.size(14.dp), tint = ThreadPalette.TextSecondary)
            Text(toolLine(g.action, g.details), style = toolStyle(), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = g.office).then(if (g.cards) Modifier else Modifier.tagged(Tags.Worker.threadGroupSummary(g.id))))
            Chevron(g.open)
        }
        if (g.failed > 0) Text("${g.failed} failed", style = endStyle().copy(color = ThreadPalette.Danger), maxLines = 1)
        if (!g.office || !g.open) g.settled?.let { Text(it, style = endStyle(), maxLines = 1) }
    }
}

private const val SPIN_MS = 3_200f
private val Retry = Regex("retry|error|fail", RegexOption.IGNORE_CASE)
private val RetryColor = Color(0xFFE5A93C)
/**
 * What the worker is doing right now. The line keeps its place for good: at the end of a turn its words are gone at once and the rest fades.
 * [wordless], it leaves the telling to the reply that is being written above it.
 */
@Composable internal fun LiveLine(line: ThreadLiveLine?, silence: LiveSilence, context: String?) {
    val motion = LocalThreadMotion.current
    var last by remember { mutableStateOf(line) }
    var usage by remember { mutableStateOf(context) }
    val silent = silence != LiveSilence.None
    if (line != null) { last = line; if (!silent) usage = context }
    val usageInk = animateFloatAsState(if (silent) 0f else 1f, if (motion && silence != LiveSilence.Spoken) tween(LiveWords.OUT_MS) else snap(), label = "context")
    val alpha = animateFloatAsState(if (line != null) 1f else 0f, if (motion) tween(ThreadChange.ENTER_MS.toInt()) else snap(), label = "live")
    val style = toolStyle().copy(fontFeatureSettings = "tnum")
    val retry = last?.let { it.kind == ThreadLive.PhaseKind.Operation && Retry.containsMatchIn(it.label) } == true
    val words = remember { LiveWords() }
    words.follow(if (silent || line == null || line.saysNothing) LiveTelling() else LiveTelling(line.label, line.said.orEmpty(), line.thought), atOnce = silence == LiveSilence.Spoken || line == null, motion)
    val shown = words.shown
    Layout(
        content = {
            LiveGlyph(spinning = motion && line != null && line.kind != ThreadLive.PhaseKind.Blocked, if (retry) RetryColor else MaterialTheme.colorScheme.primary)
            Text(shown.label, style = style.copy(color = if (retry) RetryColor else ThreadPalette.TextSecondary), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.graphicsLayer { this.alpha = words.ink.value })
            Text(usage.orEmpty(), style = endStyle(), maxLines = 1, modifier = Modifier.graphicsLayer { this.alpha = usageInk.value }.then(if (silent) Modifier.clearAndSetSemantics { } else if (usage != null) Modifier.tagged(Tags.Worker.THREAD_CONTEXT) else Modifier))
            Text(shown.said, style = style.copy(color = ThreadPalette.TextTertiary), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.graphicsLayer { this.alpha = words.ink.value * words.saidInk.value })
        },
        modifier = Modifier.fillMaxWidth().graphicsLayer { this.alpha = alpha.value }.then(if (line == null) Modifier.clearAndSetSemantics { } else Modifier.semantics { if (!line.saysNothing) liveRegion = LiveRegionMode.Polite; contentDescription = line.label }.tagged(Tags.Worker.THREAD_STATUS)),
    ) { parts, constraints ->
        // On a narrow page the context gives way first, and only then is the label cut short.
        val width = constraints.maxWidth
        val height = (18.sp.toPx() + 18.dp.toPx()).roundToInt()
        val above = 6.dp.roundToPx()
        val space = 8.dp.roundToPx()
        fun loose(most: Int) = Constraints(maxWidth = most.coerceAtLeast(0), maxHeight = height)
        val glyph = parts[0].measure(loose(width))
        val label = parts[1].measure(loose(width - glyph.width - space))
        val free = width - glyph.width - space - label.width
        val meta = parts[2].measure(loose(Constraints.Infinity)).takeIf { it.width > 0 && it.width + space <= free }
        val left = free - (meta?.let { it.width + space } ?: 0)
        val said = if (left > 2 * space) parts[3].measure(loose(left - space)) else null
        layout(width, above + height) {
            fun Placeable.middle(x: Int) = placeRelative(x, above + (height - this.height) / 2)
            glyph.middle(0)
            label.middle(glyph.width + space)
            said?.middle(glyph.width + space + label.width + space)
            meta?.let { it.middle(width - it.width) }
        }
    }
}
/** Turns in the draw phase alone, and goes on from the angle it had when it last stood still. */
@Composable private fun LiveGlyph(spinning: Boolean, color: Color) {
    val angle = remember { mutableFloatStateOf(0f) }
    LaunchedEffect(spinning) {
        if (!spinning) return@LaunchedEffect
        var last = withInfiniteAnimationFrameNanos { it }
        while (true) withInfiniteAnimationFrameNanos { now -> angle.floatValue = (angle.floatValue + (now - last) / 1_000_000f / SPIN_MS * 360f) % 360f; last = now }
    }
    Canvas(Modifier.size(12.dp)) {
        val reach = size.minDimension / 2
        val width = 1.4.dp.toPx()
        rotate(angle.floatValue) { for (i in 0 until 4) rotate(45f * i) { drawLine(color, Offset(center.x, center.y - reach), Offset(center.x, center.y + reach), width, StrokeCap.Round) } }
    }
}
