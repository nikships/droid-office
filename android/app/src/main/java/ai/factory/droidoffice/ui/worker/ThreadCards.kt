package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import ai.factory.droidoffice.ui.components.*
import ai.factory.droidoffice.ui.theme.*
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.*
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import kotlinx.coroutines.delay
private val ToolLabel get() = ThreadPalette.TextSecondary
private val ToolDetail get() = ThreadPalette.TextTertiary
private val ToolBorder get() = ThreadPalette.BorderStrong
private const val PROGRESS_HINT_MS = 15_000L
private const val SHOWN_CHARS = 6_000
private const val OUTPUT_CHARS = 20_000
private const val PLAN_MS = 180
private val BLEED = 6.dp
private val CONTENT_MAX = 266.dp
private val OUTPUT_MAX = 200.dp
private val Rounded4 = RoundedCornerShape(4.dp)
/** One call, or one file of a patch. */
@Composable internal fun ToolStep(t: ThreadItem.Tool, page: ThreadPage) {
    Box(Modifier.fillMaxWidth().nested(t.depth)) {
        val change = t.change?.let { t.action.changes?.getOrNull(it) }
        when {
            change != null -> FileChangeRow(t, change, page)
            t.card == ThreadCardKind.Command -> CommandRow(t, page)
            t.card == ThreadCardKind.Delegate -> DelegationRow(t, page)
            else -> ActionRow(t, page)
        }
    }
}
@Composable internal fun toolStyle(): TextStyle = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 18.sp, letterSpacing = (-0.12).sp, fontWeight = FontWeight.Normal, color = ToolLabel)
@Composable internal fun endStyle(): TextStyle = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, lineHeight = 14.sp, color = ToolDetail)
internal fun toolLine(verb: String, subject: String?): AnnotatedString = buildAnnotatedString { withStyle(SpanStyle(color = ToolLabel)) { append(verb) }; if (!subject.isNullOrBlank()) { if (verb.isNotEmpty()) append(' '); withStyle(SpanStyle(color = ToolDetail)) { append(subject.replace('\n', ' ')) } } }
private fun Modifier.bleed(x: Dp) = this.layout { m, c -> if (!c.hasBoundedWidth) { val p = m.measure(c); return@layout layout(p.width, p.height) { p.place(0, 0) } }
    val px = x.roundToPx()
    val w = c.maxWidth + px * 2
    val p = m.measure(c.copy(minWidth = w, maxWidth = w))
    layout(c.maxWidth, p.height) { p.place(-px, 0) }
}
@Composable private fun ToolRow(
    glyph: ToolCards.Glyph?,
    line: AnnotatedString,
    isOpen: Boolean,
    onToggle: () -> Unit,
    tag: String,
    toggleTag: String,
    lineWeighted: Boolean = true,
    inline: (@Composable RowScope.() -> Unit)? = null,
    endLabel: String? = null,
    failed: Boolean = false,
    office: Boolean = false,
    end: (@Composable RowScope.() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    Column(Modifier.fillMaxWidth().tagged(tag)) {
        Row(Modifier.bleed(BLEED).clip(Rounded4).disclosure(isOpen, onToggle).tagged(toggleTag).heightIn(min = ThreadLine).padding(horizontal = BLEED), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (glyph != null) Icon(ToolIcons.of(glyph), null, Modifier.size(14.dp), tint = ToolLabel)
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Text(line, style = toolStyle(), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = if (lineWeighted) Modifier.weight(1f, fill = false) else Modifier); inline?.invoke(this); if (!office) Chevron(isOpen) }
            if (endLabel != null && (failed || office || !isOpen)) Text(endLabel, style = if (failed) endStyle().copy(color = ThreadPalette.Danger) else endStyle(), maxLines = 1)
            end?.invoke(this)
            if (office) Chevron(isOpen)
        }
        Disclosed(isOpen) { Column(Modifier.fillMaxWidth().padding(top = 2.dp, bottom = 6.dp)) { content() } }
    }
}
@Composable private fun ToolBox(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) { val scroll = rememberScrollState(); Column(modifier.bleed(BLEED).clip(Rounded4).background(ThreadPalette.Surface).border(1.dp, ToolBorder, Rounded4).heightIn(max = CONTENT_MAX).verticalScroll(scroll), content = content) }
@Composable private fun ActionRow(t: ThreadItem.Tool, page: ThreadPage) {
    val a = t.action
    val isOpen = ThreadView.Open.action(a, page.open)
    val (verb, subject) = ToolCards.words(a)
    ToolRow(ToolCards.glyph(a), remember(verb, subject) { toolLine(verb, subject) }, isOpen, { page.flip(a.id, isOpen, t.key) }, Tags.Worker.threadEntry(a.id), Tags.Worker.threadToggle(a.id), endLabel = ToolCards.endLabel(a) ?: a.status.takeIf { it.isNotEmpty() }, failed = a.state == ActivityState.Failed, office = a.officeTool != null) {
        ToolBox { ActionDetailsBody(a, t.entry, Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) }
    }
}
@Composable private fun CommandRow(t: ThreadItem.Tool, page: ThreadPage) {
    val a = t.action
    val entry = t.entry
    val working = a.state == ActivityState.Working
    val live = t.live
    val isOpen = ThreadView.Open.action(a, page.open)
    val command = remember(a, entry?.input) { a.command?.command?.takeIf { it.isNotBlank() } ?: a.arguments?.text(entry?.input)?.takeIf { it.isNotBlank() } ?: a.detail.orEmpty() }
    val title = ToolCards.commandTitle(a.command?.summary)
    val output = live?.output ?: entry?.let { ThreadView.outputText(it, pictures = false) }
    val nested = t.depth > 0
    ToolRow(
        ToolCards.Glyph.Terminal, remember(title, nested) { if (nested) toolLine("Ran", title) else toolLine(title, null) }, isOpen, { page.flip(a.id, isOpen, t.key) }, Tags.Worker.threadEntry(a.id), Tags.Worker.threadToggle(a.id),
        inline = if (working && !isOpen) ({ ProgressHint() }) else null,
        endLabel = if (a.state == ActivityState.Failed) a.failedLabel ?: "Command failed" else ToolCards.endLabel(a), failed = a.state == ActivityState.Failed,
        end = if (isOpen) { { DisableSelection { CopyActionChip(label = "Copy command output", textToCopy = ToolCards.commandCopy(command, output), clipTitle = "Command", tag = Tags.Worker.threadCommandCopy(a.id), iconOnly = true) } } } else null,
    ) {
        ToolBox {
            val moreKey = "output:" + a.id
            val expanded = page.open[moreKey] == true
            Clamp(OUTPUT_MAX, expanded, onExpand = { page.flip(moreKey, false, t.key) }, label = "Expand command output", tag = Tags.Worker.threadMore(a.id)) {
                ThreadSelection {
                    Text(remember(command, output, working, entry == null, live?.more) { commandText(command, output, working, loaded = entry != null || live != null, more = live?.more ?: 0) }, style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, lineHeight = 17.sp), modifier = Modifier.fillMaxWidth().padding(start = 10.dp, end = 12.dp, top = 3.dp, bottom = 3.dp))
                }
            }
            val pictures = entry?.images.orEmpty()
            if (pictures.isNotEmpty() && LocalPictureSource.current != null) { Box(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) { ThreadPictures(pictures, a.title, a.detail, end = false) } }
        }
    }
}
private fun commandText(command: String, output: String?, working: Boolean, loaded: Boolean, more: Int): AnnotatedString = buildAnnotatedString {
    if (command.isNotBlank()) { withStyle(SpanStyle(color = ToolDetail)) { append("$ ") }; for (tok in Markdown.tokenizeCode(command.trim(), "sh")) { withStyle(SpanStyle(color = tokenColor(tok.kind, ThreadPalette.TextSecondary))) { append(tok.text) } } }
    fun dim(s: String) { if (length > 0) append('\n'); withStyle(SpanStyle(color = ToolDetail)) { append(s) } }
    when {
        output.isNullOrEmpty() && working -> dim(ToolCards.WAITING_FOR_OUTPUT)
        output == null && !loaded -> dim(ThreadView.NOT_LOADED)
        output.isNullOrEmpty() -> Unit
        else -> {
            val clipped = output.length > OUTPUT_CHARS
            for (l in ToolCards.outputLines(if (clipped) output.take(OUTPUT_CHARS) else output)) { if (length > 0) append('\n'); withStyle(SpanStyle(color = if (l.dim) ToolDetail else ThreadPalette.TextSecondary)) { append(l.text.ifEmpty { " " }) } }
            if (more > 0) dim("... and $more more ${if (more == 1) "line" else "lines"}")
            if (clipped) dim("Showing the first $OUTPUT_CHARS of ${output.length} characters. Raw TTY has the rest.")
        }
    }
}
private fun tokenColor(kind: Markdown.TokenKind, plain: Color): Color = when (kind) {
    Markdown.TokenKind.Plain -> plain
    Markdown.TokenKind.Keyword -> ThreadPalette.AccentHover
    Markdown.TokenKind.Type -> ThreadPalette.Info
    Markdown.TokenKind.String -> ThreadPalette.Success
    Markdown.TokenKind.Number -> ThreadPalette.Warning
    Markdown.TokenKind.Comment -> ThreadPalette.TextTertiary
}
@Composable private fun ProgressHint() {
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { delay(PROGRESS_HINT_MS); shown = true }
    if (shown) Text("Tap to see progress", style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp, color = ToolDetail), maxLines = 1, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
}
@Composable private fun Clamp(max: Dp, expanded: Boolean, onExpand: () -> Unit, label: String, tag: String, content: @Composable () -> Unit) {
    var overflows by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth()) {
        Box(
            Modifier.fillMaxWidth().clipToBounds().layout { m, cs -> val p = m.measure(cs.copy(maxHeight = Constraints.Infinity))
                val limit = max.roundToPx()
                val over = p.height > limit
                if (over != overflows) overflows = over
                layout(p.width, if (expanded || !over) p.height else limit) { p.place(0, 0) }
            },
        ) { content() }
        if (overflows && !expanded) {
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(63.dp).background(Brush.verticalGradient(listOf(Color.Transparent, ThreadPalette.Surface))).clickable(onClickLabel = label, role = Role.Button, onClick = onExpand).tagged(tag)) { Icon(OfficeIcons.Chevron, label, Modifier.align(Alignment.BottomCenter).padding(bottom = 8.dp).size(12.dp).graphicsLayer { rotationZ = 90f }, tint = ThreadPalette.TextSecondary) }
        }
    }
}
@Composable private fun FileChangeRow(t: ThreadItem.Tool, change: ThreadFileChange, page: ThreadPage) {
    val action = t.action
    val key = t.key
    val preview = LocalFilePreview.current
    val isOpen = ThreadView.Open.change(key, change, page.open)
    val floorDir = page.floorDir
    val relPath = remember(change.path, floorDir) { ThreadView.workspacePath(change.path, floorDir) }
    val usable = action.state != ActivityState.Failed && change.kind != FileChangeKind.Deleted
    val openAt: ((Int?) -> Unit)? = if (preview != null && relPath != null && usable) { { line -> preview.openFilePreview(relPath, line) } } else null
    val name = ToolCards.baseName(change.path)
    val verb = action.verb?.takeIf { action.changes?.size == 1 && it.isNotBlank() } ?: ToolCards.changeLabel(change.kind, change.additions, change.deletions)
    val deliverable = openAt != null && change.kind == FileChangeKind.Added && action.state == ActivityState.Complete && ThreadView.deliverable(change.path)
    Box(Modifier.fillMaxWidth().then(if (t.change == 0) Modifier.tagged(Tags.Worker.threadEntry(action.id)) else Modifier)) {
        ToolRow(
            if (action.icon == "patch") ToolCards.Glyph.Patch else ToolCards.changeGlyph(change.kind), remember(verb) { toolLine(verb, null) }, isOpen, { page.flip(key, isOpen) }, Tags.Worker.threadChange(key), Tags.Worker.threadToggle(key),
            lineWeighted = false,
            inline = {
                NamePill(name, onClick = openAt?.let { { it(ThreadView.targetLine(change)) } }, label = "Open $name", tag = Tags.Worker.threadChangeOpen(key), modifier = Modifier.weight(1f, fill = false))
                // "Write 6 lines" has said it, and only the result tells what an overwritten file lost.
                if (action.icon != "create" && (change.additions > 0 || change.deletions > 0)) DiffCounts(change.additions, change.deletions, divided = true)
            },
            endLabel = if (action.state == ActivityState.Failed) action.failedLabel ?: ToolCards.changeError(change.kind) else ToolCards.endLabel(action), failed = action.state == ActivityState.Failed,
            end = when {
                deliverable -> ({ PreviewChip("Preview $name", Tags.Worker.threadChangePreview(key)) { openAt(null) } })
                openAt != null -> ({ RowIcon(ToolIcons.ArrowRight, "Open $name in Files") { openAt(ThreadView.targetLine(change)) } })
                else -> null
            },
        ) {
            ToolBox {
                when {
                    change.lines.isNotEmpty() -> DiffBody(change, key, page, openAt)
                    action.state == ActivityState.Failed -> ActionDetailsBody(action, t.entry, Modifier.padding(horizontal = 10.dp, vertical = 8.dp))
                    else -> Text(if (change.generated) "Generated file updated." else "No diff available", style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary), modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp))
                }
            }
        }
    }
}
@Composable private fun NamePill(name: String, onClick: (() -> Unit)?, label: String, tag: String, modifier: Modifier = Modifier) {
    Box(modifier.then(if (onClick != null) Modifier.clip(Rounded4).clickable(onClickLabel = label, role = Role.Button, onClick = onClick).tagged(tag).sizeIn(minWidth = ThreadLine, minHeight = ThreadLine) else Modifier), contentAlignment = Alignment.CenterStart) {
        Text(name, style = toolStyle().copy(fontSize = 12.sp, lineHeight = 16.sp, color = ThreadPalette.TextSecondary), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.clip(Rounded4).background(ThreadPalette.SurfaceHover).padding(horizontal = 8.dp, vertical = 4.dp))
    }
}
@Composable private fun RowIcon(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) { Box(Modifier.size(ThreadLine).clip(Rounded4).clickable(onClickLabel = label, role = Role.Button, onClick = onClick).semantics { contentDescription = label }, contentAlignment = Alignment.Center) { Icon(icon, null, Modifier.size(12.dp), tint = ToolDetail) } }
@Composable private fun PreviewChip(label: String, tag: String, onClick: () -> Unit) {
    Row(Modifier.clip(Rounded4).clickable(onClickLabel = label, role = Role.Button, onClick = onClick).tagged(tag).heightIn(min = ThreadLine).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) { Text("Preview", style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp, color = ToolDetail)); Icon(ToolIcons.Maximize, null, Modifier.size(10.dp), tint = ToolDetail) }
}
@Composable private fun DiffCounts(additions: Int, deletions: Int, divided: Boolean = false) {
    val style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, lineHeight = 16.sp, fontFeatureSettings = "tnum")
    Row((if (divided) Modifier.drawBehind { drawLine(ToolBorder, Offset(0f, 0f), Offset(0f, size.height), 1.dp.toPx()) }.padding(start = 8.dp) else Modifier), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { if (additions > 0) Text("+$additions", style = style.copy(color = ThreadPalette.Add)); if (deletions > 0) Text("−$deletions", style = style.copy(color = ThreadPalette.Del)) }
}
@Composable private fun DiffBody(change: ThreadFileChange, changeKey: String, page: ThreadPage, openAt: ((Int?) -> Unit)?) {
    val rows = remember(change.lines) { ToolCards.diffRows(change.lines) }
    val lang = remember(change.path) { change.path.substringAfterLast('/').substringAfterLast('.', "").lowercase().ifEmpty { null } }
    val digits = remember(change.lines) { (change.lines.maxOfOrNull { maxOf(it.oldLine ?: 0, it.newLine ?: 0) } ?: 0).toString().length.coerceAtLeast(2) }
    val numbered = remember(change.lines) { ThreadView.numbered(change) }
    val runs = remember(rows, page.open.toMap()) { diffRuns(rows, changeKey, page.open) }
    Box(Modifier.fillMaxWidth().heightIn(max = OUTPUT_MAX).verticalScroll(rememberScrollState())) {
        Column(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).width(IntrinsicSize.Max).padding(vertical = 3.dp)) {
            var lastNew: Int? = null
            for (run in runs) {
                when (run) {
                    is DiffRun.Lines -> { DiffLines(run.lines, lang, digits, numbered); run.lines.lastOrNull { it.newLine != null }?.newLine?.let { lastNew = it } }
                    is DiffRun.Hidden -> {
                        val h = run.row
                        val start = h.startLine ?: lastNew?.plus(1)
                        val onTap: (() -> Unit)? = when {
                            h.lines.isNotEmpty() -> ({ page.flip("$changeKey:${h.key}", false, changeKey) })
                            openAt != null && start != null -> ({ openAt(start) })
                            else -> null
                        }
                        HiddenLines(h.count, onTap, Tags.Worker.threadMore("$changeKey:${h.key}"))
                    }
                }
            }
        }
    }
    if (change.truncated) { Text("Showing the first ${change.lines.size} diff lines.", style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp, color = ToolDetail), modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) }
}
private sealed interface DiffRun {
    data class Lines(val lines: List<ThreadDiffLine>) : DiffRun
    data class Hidden(val row: ToolCards.DiffRow.Hidden) : DiffRun
}
private fun diffRuns(rows: List<ToolCards.DiffRow>, changeKey: String, open: Map<String, Boolean>): List<DiffRun> {
    val out = ArrayList<DiffRun>()
    val pending = ArrayList<ThreadDiffLine>()
    fun flush() { if (pending.isNotEmpty()) out += DiffRun.Lines(pending.toList()); pending.clear() }
    for (r in rows) {
        when (r) {
            is ToolCards.DiffRow.Line -> pending += r.line
            is ToolCards.DiffRow.Hidden -> if (r.lines.isNotEmpty() && open["$changeKey:${r.key}"] == true) { pending += r.lines } else { flush(); out += DiffRun.Hidden(r) }
        }
    }
    flush()
    return out
}
@Composable private fun DiffLines(lines: List<ThreadDiffLine>, lang: String?, digits: Int, numbered: Boolean) {
    val text = remember(lines, lang, digits, numbered) { formatDiffLines(lines, lang, digits, numbered) }
    var layout by remember(lines) { mutableStateOf<TextLayoutResult?>(null) }
    Text(
        text,
        style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, lineHeight = 17.sp),
        softWrap = false,
        onTextLayout = { layout = it },
        modifier = Modifier.fillMaxWidth().drawBehind {
            val l = layout ?: return@drawBehind
            for (idx in 0 until minOf(lines.size, l.lineCount)) {
                val bg = when (lines[idx].kind) {
                    DiffLineKind.Add -> ThreadPalette.AddRow
                    DiffLineKind.Del -> ThreadPalette.DelRow
                    else -> continue
                }
                val top = l.getLineTop(idx)
                drawRect(bg, topLeft = Offset(0f, top), size = Size(size.width, l.getLineBottom(idx) - top))
            }
        }.padding(end = 12.dp),
    )
}
private fun formatDiffLines(lines: List<ThreadDiffLine>, lang: String?, digits: Int, numbered: Boolean): AnnotatedString = buildAnnotatedString {
    lines.forEachIndexed { idx, line -> if (idx > 0) append('\n')
        val clean = line.text.replace('\n', ' ').replace('\r', ' ')
        val num = when (line.kind) {
            DiffLineKind.Del -> line.oldLine
            DiffLineKind.Add, DiffLineKind.Ctx -> line.newLine
            else -> null
        }
        val (sign, signColor) = when (line.kind) {
            DiffLineKind.Add -> "+" to ThreadPalette.Add
            DiffLineKind.Del -> "-" to ThreadPalette.Del
            else -> " " to ToolDetail
        }
        append("  ")
        if (numbered) withStyle(SpanStyle(color = ToolDetail)) { append((num?.toString() ?: "").padStart(digits)) }
        withStyle(SpanStyle(color = signColor)) { append(" $sign ") }
        if (line.kind == DiffLineKind.Note || line.kind == DiffLineKind.Hunk) { withStyle(SpanStyle(color = ToolDetail)) { append(clean) }; return@forEachIndexed }
        for (tok in Markdown.tokenizeCode(clean, lang)) { withStyle(SpanStyle(color = tokenColor(tok.kind, ThreadPalette.Text))) { append(tok.text) } }
    }
}
@Composable private fun HiddenLines(count: Int, onTap: (() -> Unit)?, tag: String) {
    val label = if (count == 1) "1 hidden line" else "$count hidden lines"
    Row(Modifier.fillMaxWidth().background(ThreadPalette.SurfaceRaised).then(if (onTap != null) Modifier.clickable(onClickLabel = "Show $label", role = Role.Button, onClick = onTap) else Modifier).tagged(tag).heightIn(min = if (onTap != null) ThreadLine else 24.dp).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Icon(ToolIcons.ChevronsUpDown, null, Modifier.size(12.dp), tint = ToolDetail); Text(label, style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, lineHeight = 14.sp, color = ToolDetail), maxLines = 1) }
}
@Composable private fun DelegationRow(t: ThreadItem.Tool, page: ThreadPage) {
    val a = t.action
    val del = a.delegation
    val (verb, subject) = if (a.verb != null) ToolCards.words(a) else { val agent = del?.agent?.ifBlank { null } ?: "Subagent"; agent to (del?.summary?.ifBlank { null } ?: a.title) }
    val isOpen = ThreadView.Open.action(a, page.open)
    val open = page.openWorker
    ToolRow(
        ToolCards.glyph(a), remember(verb, subject) { toolLine(verb, subject) }, isOpen, { page.flip(a.id, isOpen, t.key) }, Tags.Worker.threadEntry(a.id), Tags.Worker.threadToggle(a.id),
        endLabel = ToolCards.endLabel(a) ?: a.status.takeIf { a.officeTool != null && it.isNotEmpty() }, failed = a.state == ActivityState.Failed, office = a.officeTool != null,
        end = if (open == null) null else t.worker?.let { to ->
            {
                Row(Modifier.clip(Rounded4).clickable(onClickLabel = "Open ${to.name}", role = Role.Button) { open(to.id) }.tagged(Tags.Worker.threadDelegateOpen(a.id)).heightIn(min = ThreadLine).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) { Text("Open", style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp, color = ToolDetail)); Icon(ToolIcons.Maximize, null, Modifier.size(10.dp), tint = ToolDetail) }
            }
        },
    ) { ToolBox { ActionDetailsBody(a, t.entry, Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) } }
}
@Composable private fun ActionDetailsBody(a: ThreadModelAction, entry: ThreadEntry?, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val canShow = LocalPictureSource.current != null
        a.officeTool?.let { Text(it, style = LocalOfficeType.current.monoBody.copy(fontSize = 12.sp, color = ToolLabel)) }
        when (val d = remember(a, entry?.input, entry?.output, entry?.images, canShow) { ThreadView.detail(a, entry, canShow) }) {
            ThreadView.Detail.NotLoaded -> Text(ThreadView.NOT_LOADED, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = ToolDetail), modifier = Modifier.tagged(Tags.Worker.threadNotLoaded(a.id)))
            is ThreadView.Detail.Shown -> {
                d.arguments?.let { (label, body) -> Mono(label, body, ThreadPalette.TextSecondary) }
                val pictures = d.images.isNotEmpty()
                if (d.recorded) { if (d.output.isNotEmpty() || !pictures) { Mono(d.result, d.output.ifEmpty { "(empty)" }, if (a.state == ActivityState.Failed) ThreadPalette.Danger else ThreadPalette.TextSecondary) }; if (pictures) ThreadPictures(d.images, a.title, a.detail, end = false) } else { Text(d.result, style = endStyle()); Text(d.output, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = ToolDetail)) }
            }
        }
    }
}
@Composable private fun Mono(label: String, body: String, color: Color) {
    Text(label, style = endStyle())
    val shown = if (body.length > SHOWN_CHARS) body.take(SHOWN_CHARS) else body
    ThreadSelection { Text(shown, style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, lineHeight = 17.sp, color = color)) }
    if (shown.length < body.length) { Text("Showing the first $SHOWN_CHARS of ${body.length} characters. Raw TTY has the rest.", style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp, color = ToolDetail)) }
}
@Composable private fun StepMark(step: PlanStep) {
    Box(Modifier.size(16.dp).clearAndSetSemantics { contentDescription = ToolCards.stepState(step) }, contentAlignment = Alignment.Center) {
        when {
            step.done -> Icon(OfficeIcons.Check, null, Modifier.size(12.dp), tint = ThreadPalette.TextSecondary)
            step.active -> Box(Modifier.size(6.dp).background(ThreadPalette.Accent, CircleShape))
            else -> Box(Modifier.size(6.dp).border(1.dp, ThreadPalette.TextSecondary, CircleShape))
        }
    }
}
@Composable private fun PlanList(steps: List<PlanStep>, modifier: Modifier = Modifier, lines: Int = 2) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (s in steps) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { StepMark(s); Text(s.text, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, lineHeight = 16.sp, color = if (s.done) ThreadPalette.TextSecondary else ThreadPalette.Text), maxLines = lines, overflow = TextOverflow.Ellipsis) }
        }
    }
}
/** The plan above the composer: a checklist, not a second status. Closed, it is always one line, so going through the steps never moves the page. */
@Composable internal fun StickyPlanBar(plan: ActivePlan?, isOpen: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier) {
    val current = plan?.takeUnless { it.steps.isEmpty() }
    var last by remember { mutableStateOf(current) }
    if (current != null) last = current
    val motion = LocalThreadMotion.current
    fun <T> spec(): FiniteAnimationSpec<T> = if (motion) tween(PLAN_MS) else snap()
    AnimatedVisibility(current != null, enter = expandVertically(spec(), expandFrom = Alignment.Top) + fadeIn(spec()), exit = shrinkVertically(spec(), shrinkTowards = Alignment.Top) + fadeOut(spec())) {
        val held = last ?: return@AnimatedVisibility
        val shown = remember(held, isOpen) { if (held.allDone && !isOpen) listOf(PlanStep(true, false, "All steps completed")) else ToolCards.planShown(held.steps, isOpen).let { if (isOpen) it else it.take(1) } }
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            Row(modifier.animateContentSize(spec()).panel(Rounded4, ThreadPalette.Surface, ToolBorder).tagged(Tags.Worker.THREAD_PLAN), verticalAlignment = Alignment.Top) {
                Box(Modifier.weight(1f).heightIn(max = 240.dp).verticalScroll(rememberScrollState())) { PlanList(shown, Modifier.padding(start = 12.dp, top = 16.dp, bottom = 16.dp), lines = if (isOpen) 2 else 1) }
                Box(Modifier.size(ThreadLine).clip(Rounded4).disclosure(isOpen, onToggle).semantics { contentDescription = if (isOpen) "Collapse plan progress" else "Expand plan progress" }.tagged(Tags.Worker.THREAD_PLAN_TOGGLE), contentAlignment = Alignment.Center) { Icon(if (isOpen) ToolIcons.ChevronsDownUp else ToolIcons.ChevronsUpDown, null, Modifier.size(14.dp), tint = ThreadPalette.TextSecondary) }
            }
        }
    }
}
