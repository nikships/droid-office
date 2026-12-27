package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import ai.factory.droidoffice.ui.components.*
import ai.factory.droidoffice.ui.theme.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.*
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.draw.*
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.*
import androidx.compose.ui.layout.*
import androidx.compose.ui.platform.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.*
import androidx.compose.ui.text.style.*
import androidx.compose.ui.unit.*
import androidx.compose.ui.window.*
import kotlinx.coroutines.*
private const val COPY_FEEDBACK_MS = 2_000L
/** What every block of one text shares. */
@Immutable private class Look(val body: TextStyle, val mono: FontFamily, val surface: Color, val rich: Boolean, val opener: ((WorkspacePaths.Ref) -> Unit)?)
@Composable internal fun MarkdownText(source: String, modifier: Modifier = Modifier, surface: Color = ThreadPalette.Bg, breaks: Boolean = false) {
    MarkdownBlocks(remember(source, breaks) { Markdown.parse(source, breaks) }, modifier, surface = surface)
}
/**
 * Blocks are told apart by instance: one that is handed in again unchanged is not drawn again, so a text growing at its end costs one block.
 * [shown] tells how many characters of each block show by now; the rest has its place already.
 */
@Composable internal fun MarkdownBlocks(blocks: List<Markdown.Block>, modifier: Modifier = Modifier, growing: Boolean = false, shown: ((block: Int) -> Int)? = null, onOpenPath: ((WorkspacePaths.Ref) -> Unit)? = null, rich: Boolean = false, surface: Color = ThreadPalette.Bg) {
    val open = rememberUpdatedState(onOpenPath)
    val opener: ((WorkspacePaths.Ref) -> Unit)? = if (onOpenPath != null) remember { { ref: WorkspacePaths.Ref -> open.value?.invoke(ref) } } else null
    val body = MaterialTheme.typography.bodyLarge.copy(fontSize = 15.sp, lineHeight = 22.sp, letterSpacing = (-0.02).em)
    val mono = LocalOfficeType.current.mono
    val look = remember(body, mono, surface, rich, opener) { Look(body, mono, surface, rich, opener) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) { blocks.forEachIndexed { i, b -> MarkdownBlock(b, look, growing && (b is Markdown.Block.Widget || b is Markdown.Block.Code), if (shown == null) null else remember(shown, i) { { shown(i) } }) } }
}
/** Text of a block, as many characters of it as [count] tells. A line shows once there is room for all of it. */
@Composable private fun Words(text: AnnotatedString, style: TextStyle, count: (() -> Int)?, modifier: Modifier = Modifier, textAlign: TextAlign? = null, softWrap: Boolean = true, maxLines: Int = Int.MAX_VALUE, lines: ThreadLines = remember { ThreadLines() }) =
    Text(text, style = style, textAlign = textAlign, softWrap = softWrap, maxLines = maxLines, onTextLayout = lines.laid, modifier = modifier.wholeLines(lines, LocalThreadRoom.current, count))
@Composable private fun Words(spans: List<Markdown.Span>, look: Look, style: TextStyle, count: (() -> Int)?, modifier: Modifier = Modifier, lines: ThreadLines = remember { ThreadLines() }) =
    Words(styled(spans, look.mono, look.opener), style, if (count == null || spans.none { it.math != null }) count else remember(spans, count) { { drawn(spans, count()) } }, modifier, lines = lines)
/** How much of the drawn text the first [count] characters of [spans] are: a formula is written differently than it is drawn. */
private fun drawn(spans: List<Markdown.Span>, count: Int): Int {
    var left = count
    var at = 0
    for (span in spans) {
        val math = span.math?.let(TexMath::inline)
        if (span.text.length > left) return if (math != null) at else at + left
        left -= span.text.length
        at += math?.sumOf { it.text.length } ?: span.text.length
    }
    return at
}
/** Something that shows whole once [count] has reached it. */
@Composable private fun Whole(count: (() -> Int)?, content: @Composable () -> Unit) = if (count == null) content() else Box(Modifier.fillMaxWidth().downTo { if (count() > 0) Float.MAX_VALUE else 0f }) { content() }
@Composable private fun MarkdownBlock(b: Markdown.Block, look: Look, growing: Boolean, count: (() -> Int)?) {
    val body = look.body
    val mono = look.mono
    val opener = look.opener
    when (b) {
        is Markdown.Block.Heading -> Words(b.spans, look, body.copy(fontSize = if (b.level <= 3) 16.sp else 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = if (b.level == 6) ThreadPalette.Text.copy(alpha = 0.7f) else ThreadPalette.Text), count, Modifier.padding(top = 4.dp))
        is Markdown.Block.Paragraph -> Words(b.spans, look, body, count)
        is Markdown.Block.Item -> Row(Modifier.padding(start = (b.depth * 14).dp)) {
            val lines = remember { ThreadLines() }
            val marker = when (b.checked) {
                true -> "☑"
                false -> "☐"
                null -> b.marker
            }
            Words(AnnotatedString(marker), body.copy(color = if (b.checked == true) ThreadPalette.Success else ThreadPalette.TextSecondary), if (count == null) null else remember(count) { { if (count() > 0) Int.MAX_VALUE else 0 } }, Modifier.width(if (b.marker.length > 2) 30.dp else 20.dp))
            Words(b.spans, look, if (b.checked == true) body.copy(color = ThreadPalette.TextSecondary, textDecoration = TextDecoration.LineThrough) else body, count, lines = lines)
        }
        is Markdown.Block.Quote -> {
            val lines = remember { ThreadLines() }
            Row(Modifier.height(IntrinsicSize.Min).then(if (count == null) Modifier else Modifier.downTo { lines.bottom(lines.line(count())) })) { Box(Modifier.width(4.dp).fillMaxHeight().background(ThreadPalette.BorderStrong)); Words(b.spans, look, body.copy(color = ThreadPalette.TextSecondary), count, Modifier.padding(start = 16.dp), lines) }
        }
        is Markdown.Block.Alert -> Whole(count) { AlertCard(b, body, look) }
        is Markdown.Block.Code -> if (look.rich && b.language.equals("mermaid", ignoreCase = true)) { Whole(count) { MermaidBlock(b, growing) } } else { CodeBlockCard(b, count) }
        is Markdown.Block.Widget -> Whole(count) { WidgetBlock(b, growing, mono) }
        is Markdown.Block.Math -> Whole(count) { MathBlock(b, body) }
        is Markdown.Block.Image -> Whole(count) { MarkdownImage(b.alt, b.src, body) }
        is Markdown.Block.Video -> Whole(count) { MarkdownVideo(b, body, opener) }
        Markdown.Block.Rule -> Whole(count) { Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).height(1.dp).background(ThreadPalette.Border)) }
        is Markdown.Block.Table -> Table(b, body.copy(fontSize = 12.sp, lineHeight = 20.7.sp), mono, look.surface, opener, count)
    }
}
private const val CODE_LINES = 10
@Composable private fun CodeBlockCard(b: Markdown.Block.Code, count: (() -> Int)?) {
    val label = remember(b.language) { b.language?.trim()?.ifEmpty { null } ?: "code" }
    // Folded, the card is as tall as one with just so many lines, so a line too many only adds the switch under it.
    val first = remember(b.text) { b.text.lineSequence().take(CODE_LINES).joinToString("\n") }
    val long = first.length < b.text.length
    val lines = remember { ThreadLines() }
    var expanded by rememberSaveable { mutableStateOf(false) }
    val shape = RoundedCornerShape(4.dp)
    val upTo = if (count == null) Modifier else Modifier.downTo { val n = count(); if (n >= first.length) Float.MAX_VALUE else if (n == 0) 0f else (ThreadLine + 8.dp).toPx() + lines.bottom(lines.line(n)) }
    Column(Modifier.fillMaxWidth().then(upTo).panel(shape, ThreadPalette.Surface, ThreadPalette.BorderStrong)) {
        DisableSelection {
            Row(Modifier.fillMaxWidth().height(ThreadLine).padding(start = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(label, style = LocalOfficeType.current.monoBody.copy(fontSize = 12.sp, lineHeight = 20.7.sp, color = ThreadPalette.TextTertiary), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                CopyActionChip(label = "Copy code", textToCopy = b.text, clipTitle = "Code", tag = Tags.Worker.THREAD_CODE_COPY, iconOnly = true)
            }
        }
        Box(if (long && expanded) Modifier.fillMaxWidth().heightIn(max = 500.dp).verticalScroll(rememberScrollState()) else Modifier.fillMaxWidth()) { CodeBody(if (expanded) b.text else first, b.language, background = ThreadPalette.Surface, count, lines) }
        if (long) {
            DisableSelection {
                Box(Modifier.fillMaxWidth().height(1.dp).background(ThreadPalette.BorderStrong))
                Box(Modifier.fillMaxWidth().toggleable(expanded, role = Role.Switch, onValueChange = { expanded = it }).height(ThreadLine), contentAlignment = Alignment.Center) { Text(if (expanded) "Show less" else "Show more", style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary)) }
            }
        }
    }
}
/** Code keeps its lines and its indentation: what is too wide scrolls sideways. */
@Composable internal fun CodeBody(text: String, language: String?, background: Color = ThreadPalette.Code, count: (() -> Int)? = null, lines: ThreadLines = remember { ThreadLines() }) {
    val highlighted = remember(text, language) { highlightedCode(text, language) }
    CodeScroll(background, bordered = false) { scroll -> Words(highlighted, LocalOfficeType.current.monoBody.copy(fontSize = 12.sp, lineHeight = 20.7.sp), count, scroll.background(background).padding(8.dp), softWrap = false, lines = lines) }
}
@Composable private fun AlertCard(b: Markdown.Block.Alert, body: TextStyle, look: Look) {
    val (color, icon) = when (b.kind) {
        Markdown.AlertKind.Note -> ThreadPalette.TextSecondary to ToolIcons.Info
        Markdown.AlertKind.Tip -> ThreadPalette.TextSecondary to OfficeIcons.Sparkle
        Markdown.AlertKind.Important -> Color(0xFFFFA675) to OfficeIcons.Comment
        Markdown.AlertKind.Warning -> Color(0xFFF7A828) to ToolIcons.TriangleAlert
        Markdown.AlertKind.Caution -> Color(0xFFF0442E) to ToolIcons.CircleAlert
    }
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        Box(Modifier.width(4.dp).fillMaxHeight().background(color))
        Column(Modifier.weight(1f).padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Icon(icon, null, tint = color, modifier = Modifier.size(16.dp)); Text(b.title ?: b.kind.label, style = body.copy(fontSize = 13.sp, fontWeight = FontWeight.Medium, color = color)) }
            for (paragraph in b.paragraphs) Words(paragraph, look, body, count = null)
        }
    }
}
@Composable internal fun CopyActionChip(label: String, textToCopy: String, clipTitle: String, tag: String, modifier: Modifier = Modifier, iconOnly: Boolean = false) {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copyGen by remember { mutableIntStateOf(0) }
    val copied = copyGen > 0
    val shape = RoundedCornerShape(3.dp)
    Row(
        modifier.clip(shape).clickable(role = Role.Button, onClickLabel = label) { val next = copyGen + 1; copyGen = next; scope.launch { runCatching { clipboard.setClipEntry(workerTextClip(clipTitle, textToCopy)) }; delay(COPY_FEEDBACK_MS); if (copyGen == next) copyGen = 0 } }.tagged(tag).sizeIn(minWidth = ThreadLine, minHeight = ThreadLine).padding(horizontal = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
    ) {
        val description = when {
            !iconOnly -> null
            !copied -> label
            label == "Copy code" -> "Code copied"
            else -> "Copied"
        }
        val tint = when {
            copied -> ThreadPalette.Success
            iconOnly -> ThreadPalette.TextSecondary.copy(alpha = 0.5f)
            else -> ThreadPalette.TextSecondary
        }
        Icon(if (copied) OfficeIcons.Check else OfficeIcons.Copy, contentDescription = description, tint = tint, modifier = Modifier.size(12.dp))
        if (!iconOnly) { Text(if (copied) "COPIED" else label.uppercase(), style = LocalOfficeType.current.eyebrow.copy(color = if (copied) ThreadPalette.Success else ThreadPalette.TextSecondary), maxLines = 1) }
    }
}
@Composable private fun WidgetBlock(w: Markdown.Block.Widget, streaming: Boolean, mono: FontFamily) {
    if (!w.complete) { WidgetLoadingCard(); return }
    val root = remember(w.rawJson) { JsonWidget.parse(w.rawJson) }
    if (root == null) { if (streaming) WidgetLoadingCard(); return }
    Column(Modifier.fillMaxWidth().panel(RoundedCornerShape(4.dp), ThreadPalette.Surface, ThreadPalette.Border).tagged(Tags.Worker.THREAD_WIDGET).padding(10.dp)) { RenderWidgetNode(root, mono) }
}
@Composable private fun WidgetLoadingCard() {
    DisableSelection {
        Row(Modifier.fillMaxWidth().panel(RoundedCornerShape(4.dp), ThreadPalette.Surface, ThreadPalette.Border).tagged(Tags.Worker.THREAD_WIDGET).padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Spinner(Modifier.size(12.dp), ThreadPalette.TextSecondary); Text("Rendering widget…", style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary)) }
    }
}
@Composable private fun RenderWidgetNode(node: JsonWidget.Node, mono: FontFamily) {
    when (node) {
        is JsonWidget.Node.Box -> {
            val ordered = when (node.direction) {
                JsonWidget.Direction.RowReverse, JsonWidget.Direction.ColumnReverse -> node.children.asReversed()
                else -> node.children
            }
            val gap = (node.gapDp ?: 6).dp
            val pad = (node.paddingDp ?: 0).dp
            val borderMod = when (node.border) {
                JsonWidget.BorderKind.None -> Modifier
                JsonWidget.BorderKind.Solid -> Modifier.border(1.dp, ThreadPalette.BorderStrong, RoundedCornerShape(4.dp))
                JsonWidget.BorderKind.Dashed, JsonWidget.BorderKind.Dotted -> {
                    val dash = if (node.border == JsonWidget.BorderKind.Dotted) floatArrayOf(4f, 4f) else floatArrayOf(10f, 6f)
                    Modifier.drawBehind { drawRoundRect(color = ThreadPalette.BorderStrong, cornerRadius = CornerRadius(4.dp.toPx()), style = Stroke(width = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(dash))) }
                }
            }
            val mod = Modifier.then(borderMod).then(if (pad > 0.dp) Modifier.padding(pad) else Modifier)
            if (node.direction == JsonWidget.Direction.Row || node.direction == JsonWidget.Direction.RowReverse) { FlowRow(mod.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap), verticalArrangement = Arrangement.spacedBy(gap)) { for (child in ordered) RenderWidgetNode(child, mono) } } else { Column(mod.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(gap)) { for (child in ordered) RenderWidgetNode(child, mono) } }
        }
        is JsonWidget.Node.Card -> {
            val pad = (node.paddingDp ?: 10).dp
            Column(Modifier.fillMaxWidth().panel(RoundedCornerShape(4.dp), ThreadPalette.SurfaceRaised, ThreadPalette.Border)) {
                node.title?.let { title -> Text(title.uppercase(), style = LocalOfficeType.current.eyebrow.copy(color = ThreadPalette.TextSecondary), modifier = Modifier.fillMaxWidth().background(ThreadPalette.SurfaceHigh).padding(horizontal = 10.dp, vertical = 6.dp))
                    if (node.children.isNotEmpty()) Box(Modifier.fillMaxWidth().height(1.dp).background(ThreadPalette.Border))
                }
                if (node.children.isNotEmpty()) { Column(Modifier.fillMaxWidth().padding(pad), verticalArrangement = Arrangement.spacedBy(6.dp)) { for (child in node.children) RenderWidgetNode(child, mono) } }
            }
        }
        is JsonWidget.Node.Text -> {
            val color = node.color?.let(::resolveToneColor) ?: ThreadPalette.Text
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (node.text.isNotEmpty()) { Text(node.text, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.5.sp, lineHeight = 19.sp, fontWeight = if (node.bold) FontWeight.SemiBold else FontWeight.Normal, color = color)) }
                for (child in node.children) RenderWidgetNode(child, mono)
            }
        }
        is JsonWidget.Node.Heading -> {
            val style = when (node.level) {
                1 -> MaterialTheme.typography.titleLarge
                2 -> MaterialTheme.typography.titleMedium
                3, 4 -> MaterialTheme.typography.titleSmall
                else -> MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)
            }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { if (node.text.isNotEmpty()) Text(node.text, style = style); for (child in node.children) RenderWidgetNode(child, mono) }
        }
        is JsonWidget.Node.Divider -> {
            val title = node.title
            if (title != null) {
                Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f).height(1.dp).background(ThreadPalette.Border))
                    Text(title.uppercase(), style = LocalOfficeType.current.eyebrow.copy(color = ThreadPalette.TextSecondary), modifier = Modifier.padding(horizontal = 8.dp))
                    Box(Modifier.weight(1f).height(1.dp).background(ThreadPalette.Border))
                }
            } else { Box(Modifier.fillMaxWidth().padding(vertical = 2.dp).height(1.dp).background(ThreadPalette.Border)) }
        }
        JsonWidget.Node.Newline -> Spacer(Modifier.height(6.dp))
        JsonWidget.Node.Spacer -> Spacer(Modifier.size(8.dp))
        is JsonWidget.Node.KeyValue -> {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.Top) {
                Text(node.label, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary), modifier = Modifier.weight(1f).padding(end = 10.dp))
                Text(node.value, style = LocalOfficeType.current.monoBody.copy(fontSize = 12.5.sp, lineHeight = 18.sp, color = ThreadPalette.Text))
            }
        }
        is JsonWidget.Node.StatusLine -> {
            val dotColor = when (node.status) {
                JsonWidget.StatusKind.Success -> ThreadPalette.Success
                JsonWidget.StatusKind.Error -> ThreadPalette.Danger
                JsonWidget.StatusKind.Warning -> ThreadPalette.Warning
                JsonWidget.StatusKind.Info -> ThreadPalette.Info
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) { Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor)); Text(node.text, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.5.sp, lineHeight = 19.sp)) }
        }
        is JsonWidget.Node.Badge -> {
            val fg = when (node.variant) {
                JsonWidget.BadgeVariant.Muted -> ThreadPalette.TextSecondary
                JsonWidget.BadgeVariant.Success -> ThreadPalette.Success
                JsonWidget.BadgeVariant.Warning -> ThreadPalette.Warning
                JsonWidget.BadgeVariant.Danger -> ThreadPalette.Danger
                JsonWidget.BadgeVariant.Info -> ThreadPalette.Info
                JsonWidget.BadgeVariant.Accent -> ThreadPalette.Accent
                JsonWidget.BadgeVariant.Default -> ThreadPalette.Text
            }
            val shape = RoundedCornerShape(3.dp)
            Box(Modifier.clip(shape).background(fg.copy(alpha = 0.12f)).border(1.dp, fg.copy(alpha = 0.35f), shape).padding(horizontal = 6.dp, vertical = 2.dp)) { Text(node.label.uppercase(), style = LocalOfficeType.current.eyebrow.copy(color = fg, fontSize = 10.sp)) }
        }
        is JsonWidget.Node.Metric -> {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                node.label?.let { Text(it.uppercase(), style = LocalOfficeType.current.eyebrow.copy(color = ThreadPalette.TextSecondary)) }
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    node.value?.let { Text(it, style = LocalOfficeType.current.monoBody.copy(fontSize = 20.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold, color = ThreadPalette.Text)) }
                    node.trend?.let { t -> val (arrow, c) = when (t) {
                            JsonWidget.Trend.Up -> "↑" to ThreadPalette.Success
                            JsonWidget.Trend.Down -> "↓" to ThreadPalette.Danger
                            JsonWidget.Trend.Flat -> "→" to ThreadPalette.TextSecondary
                        }
                        Text(arrow, style = LocalOfficeType.current.monoBody.copy(fontSize = 13.sp, color = c), modifier = Modifier.padding(bottom = 2.dp))
                    }
                }
            }
        }
        is JsonWidget.Node.ProgressBar -> {
            val widthDp = node.widthDp
            val mod = if (widthDp != null) Modifier.widthIn(max = widthDp.dp).fillMaxWidth() else Modifier.fillMaxWidth()
            Column(mod, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    val label = node.label
                    if (label != null) { Text(label, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis) } else { Spacer(Modifier.weight(1f)) }
                    Text("${node.percent}%", style = LocalOfficeType.current.eyebrow.copy(color = ThreadPalette.Text))
                }
                Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(2.dp)).background(ThreadPalette.SurfaceHigh)) { Box(Modifier.fillMaxWidth(node.progress).fillMaxHeight().background(ThreadPalette.Accent)) }
            }
        }
        is JsonWidget.Node.BarChart -> {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (bar in node.bars) {
                    val c = bar.color?.let(::resolveToneColor) ?: ThreadPalette.Accent
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(bar.label, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(min = 60.dp, max = 120.dp))
                        Box(Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(2.dp)).background(ThreadPalette.SurfaceHigh)) { Box(Modifier.fillMaxWidth(bar.fraction).fillMaxHeight().background(c)) }
                        Text(bar.valueLabel, style = LocalOfficeType.current.monoBody.copy(fontSize = 11.5.sp, color = ThreadPalette.Text))
                    }
                }
            }
        }
        is JsonWidget.Node.Sparkline -> {
            val lineColor = node.color?.let(::resolveToneColor) ?: ThreadPalette.Accent
            Canvas(Modifier.width(136.dp).height(32.dp).semantics { contentDescription = node.summary }) {
                val pad = 3.dp.toPx()
                val w = size.width
                val h = size.height
                val span = node.max - node.min
                val pts = node.points.mapIndexed { idx, v -> val x = if (node.points.size == 1) w / 2f else pad + (idx.toFloat() / (node.points.size - 1)) * (w - pad * 2f)
                    val y = if (span == 0.0) h / 2f else (h - pad - ((v - node.min) / span).toFloat() * (h - pad * 2f))
                    Offset(x, y)
                }
                if (pts.size >= 2) {
                    val area = Path().apply {
                        moveTo(pts.first().x, h - pad)
                        pts.forEach { lineTo(it.x, it.y) }
                        lineTo(pts.last().x, h - pad)
                        close()
                    }
                    drawPath(area, lineColor.copy(alpha = 0.16f))
                    val stroke = Path().apply { moveTo(pts.first().x, pts.first().y); pts.drop(1).forEach { lineTo(it.x, it.y) } }
                    drawPath(stroke, lineColor, style = Stroke(width = 1.75.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                } else { drawLine(lineColor, Offset(pad, h / 2f), Offset(w - pad, h / 2f), strokeWidth = 1.75.dp.toPx()) }
                pts.lastOrNull()?.let { last -> drawCircle(lineColor, radius = 2.5.dp.toPx(), center = last) }
            }
        }
        is JsonWidget.Node.Table -> {
            val headColor = node.headerColor?.let(::resolveToneColor) ?: ThreadPalette.TextSecondary
            CodeScroll(ThreadPalette.SurfaceRaised) { scroll -> Column(scroll) {
                    Row(Modifier.background(ThreadPalette.SurfaceHigh)) {
                        node.columns.forEach { col -> val wMod = Modifier.width((col.widthDp ?: 116).coerceIn(56, 260).dp).padding(horizontal = 8.dp, vertical = 6.dp)
                            Text(col.header.uppercase(), style = LocalOfficeType.current.eyebrow.copy(color = headColor), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = wMod)
                        }
                    }
                    node.rows.forEach { row -> Box(Modifier.fillMaxWidth().height(1.dp).background(ThreadPalette.Border))
                        Row {
                            node.columns.forEachIndexed { idx, col -> val wMod = Modifier.width((col.widthDp ?: 116).coerceIn(56, 260).dp).padding(horizontal = 8.dp, vertical = 6.dp)
                                Text(row.getOrElse(idx) { "" }, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text), maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = wMod)
                            }
                        }
                    }
                }
            }
        }
        is JsonWidget.Node.ListBlock -> {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                node.items.forEachIndexed { idx, item -> Row {
                        val marker = if (node.ordered) "${idx + 1}." else "•"
                        Text(marker, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary), modifier = Modifier.width(if (node.ordered) 24.dp else 16.dp))
                        Text(item, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.5.sp, lineHeight = 19.sp))
                    }
                }
            }
        }
        is JsonWidget.Node.Callout -> {
            val accent = when (node.tone) {
                JsonWidget.CalloutTone.Info -> ThreadPalette.Info
                JsonWidget.CalloutTone.Success -> ThreadPalette.Success
                JsonWidget.CalloutTone.Warning -> ThreadPalette.Warning
                JsonWidget.CalloutTone.Danger -> ThreadPalette.Danger
            }
            Column(Modifier.fillMaxWidth().panel(RoundedCornerShape(4.dp), accent.copy(alpha = 0.08f), accent.copy(alpha = 0.35f)).padding(horizontal = 10.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                node.title?.let { Text(it, style = MaterialTheme.typography.titleSmall.copy(color = accent)) }
                node.content?.let { Text(it, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text, lineHeight = 18.sp)) }
                for (child in node.children) RenderWidgetNode(child, mono)
            }
        }
        is JsonWidget.Node.Timeline -> {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                node.items.forEach { item -> val dot = when (item.status) {
                        JsonWidget.TimelineStatus.Done -> ThreadPalette.Success
                        JsonWidget.TimelineStatus.Active -> ThreadPalette.Accent
                        JsonWidget.TimelineStatus.Error -> ThreadPalette.Danger
                        JsonWidget.TimelineStatus.Pending -> ThreadPalette.TextTertiary
                    }
                    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(Modifier.padding(top = 6.dp).size(7.dp).clip(CircleShape).background(dot))
                        Column(Modifier.weight(1f)) { Text(item.title, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = ThreadPalette.Text)); item.description?.let { Text(it, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary)) } }
                    }
                }
            }
        }
    }
}
private fun resolveToneColor(tone: JsonWidget.ToneColor): Color = when (tone) {
    JsonWidget.ToneColor.Accent -> ThreadPalette.Accent
    JsonWidget.ToneColor.Success -> ThreadPalette.Success
    JsonWidget.ToneColor.Warning -> ThreadPalette.Warning
    JsonWidget.ToneColor.Danger -> ThreadPalette.Danger
    JsonWidget.ToneColor.Info -> ThreadPalette.Info
    JsonWidget.ToneColor.Muted -> ThreadPalette.TextSecondary
    JsonWidget.ToneColor.Purple -> Color(0xFFC084FC)
    is JsonWidget.ToneColor.Hex -> Color(tone.argb)
}
internal fun highlightedCode(text: String, language: String?): AnnotatedString {
    val tokens = Markdown.tokenizeCode(text, language)
    if (tokens.size <= 1 && tokens.firstOrNull()?.kind == Markdown.TokenKind.Plain) return AnnotatedString(text)
    return buildAnnotatedString {
        for (tok in tokens) {
            val c = when (tok.kind) {
                Markdown.TokenKind.Plain -> ThreadPalette.Text
                Markdown.TokenKind.Keyword -> ThreadPalette.AccentHover
                Markdown.TokenKind.Type -> ThreadPalette.Info
                Markdown.TokenKind.String -> ThreadPalette.Success
                Markdown.TokenKind.Number -> ThreadPalette.Warning
                Markdown.TokenKind.Comment -> ThreadPalette.TextSecondary
            }
            if (tok.kind == Markdown.TokenKind.Plain) append(tok.text)
            else withStyle(SpanStyle(color = c)) { append(tok.text) }
        }
    }
}
@Composable internal fun CodeScroll(background: Color, modifier: Modifier = Modifier, bordered: Boolean = true, content: @Composable (Modifier) -> Unit) {
    val scroll = rememberScrollState()
    val frame = if (bordered) { modifier.fillMaxWidth().background(background, RoundedCornerShape(4.dp)).border(1.dp, ThreadPalette.Border, RoundedCornerShape(4.dp)) } else { modifier.fillMaxWidth().background(background) }
    Box(frame) { content(Modifier.fillMaxWidth().horizontalScroll(scroll)); OverflowCue(scroll, background) }
}
@Composable private fun BoxScope.OverflowCue(scroll: ScrollState, background: Color) {
    val more by remember(scroll) { derivedStateOf { scroll.value < scroll.maxValue } }
    if (!more) return
    // The arrow has a strip of its own at the edge, and what scrolls fades out before it.
    Box(Modifier.matchParentSize().drawBehind {
        val strip = CUE_STRIP.toPx()
        val edge = (strip + 20.dp.toPx()).coerceAtMost(size.width)
        drawRect(Brush.horizontalGradient(0f to Color.Transparent, 1f - strip / edge to background, startX = size.width - edge, endX = size.width), topLeft = Offset(size.width - edge, 0f), size = Size(edge, size.height))
    })
    Box(Modifier.align(Alignment.TopEnd).padding(top = 9.dp).width(CUE_STRIP), contentAlignment = Alignment.Center) { Icon(OfficeIcons.Chevron, "Scrolls sideways", tint = ThreadPalette.TextSecondary, modifier = Modifier.size(12.dp).tagged(Tags.Worker.THREAD_CODE_HINT)) }
}
private val CUE_STRIP = 18.dp
private val CELL_MAX = 260.dp
private val CELL_MIN = 48.dp
private val CELL_PAD = 13.dp
private val CELL_SPARE = 124.dp
@Composable private fun Table(t: Markdown.Block.Table, style: TextStyle, mono: FontFamily, surface: Color, opener: ((WorkspacePaths.Ref) -> Unit)?, count: (() -> Int)? = null, actions: Boolean = true) {
    val scroll = rememberScrollState()
    val grid = remember { Grid() }
    val columns = remember(style, LocalDensity.current) { Columns() }
    val head = style.copy(fontWeight = FontWeight.SemiBold)
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var showActions by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var expanded by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(4.dp)
    // Every row there is counts for the columns, and those that don't show yet have their place.
    val upTo = if (count == null) Modifier else remember(t, count, grid) { Modifier.downTo { val rows = ThreadReveal.rows(t, count()); if (rows == null) 0f else if (rows == t.rows.size) Float.MAX_VALUE else grid.rows.getOrElse(rows + 1) { 0 }.toFloat() } }
    Box(Modifier.fillMaxWidth().then(upTo).tagged(Tags.Worker.THREAD_TABLE)) {
        Box((if (actions) Modifier.combinedClickable(onClick = {}, onLongClick = { showActions = true }) else Modifier).clip(shape).border(1.dp, ThreadPalette.BorderStrong, shape)) {
            Layout(content = { for (row in listOf(t.header) + t.rows) { row.forEachIndexed { c, cell -> Cell(cell, if (row === t.header) head else style, t.align.getOrNull(c), mono, opener) } } }, modifier = Modifier.horizontalScroll(scroll).drawBehind { grid.draw(this) }) { measurables, _ ->
                val cols = t.align.size.coerceAtLeast(1)
                val rows = measurables.size / cols
                val cap = CELL_MAX.roundToPx()
                val floor = CELL_MIN.roundToPx()
                val pad = CELL_PAD.roundToPx() * 2
                val spare = CELL_SPARE.roundToPx()
                val widths = columns.widths(cols) { c ->
                    val cells = List(rows) { r -> measurables[r * cols + c] }
                    val word = cells.maxOf { it.minIntrinsicWidth(Constraints.Infinity) }
                    val natural = maxOf(cells.maxOf { it.maxIntrinsicWidth(Constraints.Infinity) }.coerceIn(floor, cap), word)
                    // Rows still to come may have longer words, and the column can't follow them.
                    if (count == null) natural else maxOf(natural, pad + minOf((word - pad) * 2, spare))
                }
                val placeables = measurables.mapIndexed { i, m -> m.measure(Constraints.fixedWidth(widths[i % cols])) }
                val heights = IntArray(rows) { r -> (0 until cols).maxOf { c -> placeables[r * cols + c].height } }
                val width = widths.sum()
                val height = heights.sum()
                grid.columns = widths.runningFold(0) { a, w -> a + w }
                grid.rows = heights.toList().runningFold(0) { a, h -> a + h }
                grid.line = 1.dp.toPx()
                layout(width, height) { var y = 0; for (r in 0 until rows) { var x = 0; for (c in 0 until cols) { placeables[r * cols + c].place(x, y); x += widths[c] }; y += heights[r] } }
            }
            OverflowCue(scroll, surface)
        }
        if (actions) {
            DropdownMenu(expanded = showActions, onDismissRequest = { showActions = false }) {
                DropdownMenuItem(text = { Text(if (copied) "Markdown table copied" else "Copy Markdown table") }, onClick = { showActions = false; scope.launch { try { if (runCatching { clipboard.setClipEntry(workerTextClip("Markdown table", t.raw)) }.isSuccess) { copied = true; delay(COPY_FEEDBACK_MS) } } finally { copied = false } } })
                DropdownMenuItem(text = { Text("Expand Markdown table") }, onClick = { showActions = false; expanded = true })
            }
        }
    }
    if (expanded) {
        Dialog(onDismissRequest = { expanded = false }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
            Column(Modifier.fillMaxSize().background(ThreadPalette.Bg).padding(24.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) { Text("Table", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f)); IconButton(onClick = { expanded = false }) { Icon(Icons.Filled.Close, "Close table", tint = ThreadPalette.Text) } }
                Box(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()), contentAlignment = Alignment.Center) { Table(t, style, mono, surface, opener, actions = false) }
            }
        }
    }
}
@Composable private fun Cell(spans: List<Markdown.Span>, style: TextStyle, align: Markdown.Align?, mono: FontFamily, opener: ((WorkspacePaths.Ref) -> Unit)?) {
    val pad = Modifier.padding(horizontal = CELL_PAD, vertical = 8.dp)
    if (spans.none { it.code }) {
        Words(
            styled(spans, mono, opener), style, count = null, modifier = pad,
            textAlign = when (align) {
                Markdown.Align.Center -> TextAlign.Center
                Markdown.Align.Right -> TextAlign.End
                else -> TextAlign.Start
            },
        )
        return
    }
    val pieces = remember(spans) { Markdown.unbroken(spans) }
    FlowRow(
        pad,
        horizontalArrangement = when (align) {
            Markdown.Align.Center -> Arrangement.Center
            Markdown.Align.Right -> Arrangement.End
            else -> Arrangement.Start
        },
    ) { for (p in pieces) Words(styled(p, mono, opener), style, count = null, modifier = Unbroken) }
}
/** Asks for all of its text on one line, and wraps in a column that came to its width without it. */
private object Unbroken : LayoutModifier {
    override fun MeasureScope.measure(measurable: Measurable, constraints: Constraints): MeasureResult { val text = measurable.measure(constraints); return layout(text.width, text.height) { text.place(0, 0) } }
    override fun IntrinsicMeasureScope.minIntrinsicWidth(measurable: IntrinsicMeasurable, height: Int): Int = measurable.maxIntrinsicWidth(height)
}
/** The widths of a table's columns, which stay as they first showed: following a later row would wrap those above it anew. */
private class Columns {
    private var widths = IntArray(0)
    fun widths(count: Int, natural: (Int) -> Int): IntArray { if (widths.size != count) widths = IntArray(count, natural); return widths }
}
private class Grid {
    var columns by mutableStateOf(emptyList<Int>())
    var rows by mutableStateOf(emptyList<Int>())
    var line = 1f
    fun draw(scope: DrawScope) = with(scope) {
        val cs = columns
        val rs = rows
        if (cs.size < 2 || rs.size < 2) return@with
        val w = cs.last().toFloat()
        val h = rs.last().toFloat()
        val half = line / 2
        for (y in rs.drop(1).dropLast(1)) { val at = y.toFloat().coerceIn(half, h - half); drawLine(ThreadPalette.BorderStrong, Offset(0f, at), Offset(w, at), line) }
        for (x in cs.drop(1).dropLast(1)) { val at = x.toFloat().coerceIn(half, w - half); drawLine(ThreadPalette.BorderStrong, Offset(at, 0f), Offset(at, h), line) }
    }
}
private val linkStyles = TextLinkStyles(SpanStyle(color = ThreadPalette.Link))
private val fileLinkStyles = TextLinkStyles(SpanStyle())
private fun styled(spans: List<Markdown.Span>, mono: FontFamily, opener: ((WorkspacePaths.Ref) -> Unit)? = null): AnnotatedString = buildAnnotatedString {
    for (s in spans) {
        val style = SpanStyle(fontWeight = if (s.bold) FontWeight.ExtraBold else null, fontStyle = if (s.italic) FontStyle.Italic else null, fontFamily = if (s.code) mono else null, fontSize = if (s.code) 0.923.em else TextUnit.Unspecified, background = if (s.code) ThreadPalette.Code else Color.Unspecified, textDecoration = if (s.strike) TextDecoration.LineThrough else null)
        val link = s.link
        val file = s.file
        val math = s.math?.let(TexMath::inline)
        val body: AnnotatedString.Builder.() -> Unit = { withStyle(style) { if (math != null) appendMath(math) else append(s.text) } }
        when {
            link != null -> withLink(LinkAnnotation.Url(link, linkStyles), body)
            file != null && opener != null -> withLink(LinkAnnotation.Clickable("file:${file.label}", if (s.code) fileLinkStyles else linkStyles) { opener(file) }, body)
            else -> body()
        }
    }
}
internal fun mathText(tex: String): AnnotatedString? = TexMath.inline(tex)?.let { runs -> buildAnnotatedString { appendMath(runs) } }
private fun AnnotatedString.Builder.appendMath(runs: List<TexMath.Run>) {
    for (r in runs) {
        val style = SpanStyle(
            fontFamily = FontFamily.Serif,
            fontStyle = if (r.italic) FontStyle.Italic else FontStyle.Normal,
            fontWeight = if (r.bold) FontWeight.Bold else null,
            baselineShift = when (r.shift) {
                TexMath.Shift.Super -> BaselineShift.Superscript
                TexMath.Shift.Sub -> BaselineShift.Subscript
                TexMath.Shift.None -> null
            },
            fontSize = if (r.shift == TexMath.Shift.None) TextUnit.Unspecified else 0.72.em,
        )
        withStyle(style) { append(r.text) }
    }
}
