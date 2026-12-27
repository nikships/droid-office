package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import ai.factory.droidoffice.ui.components.*
import ai.factory.droidoffice.ui.theme.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.*
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.*
private const val USER_LINES = 8
private val NARROW_COLUMN = 560.dp
internal fun Modifier.userBlock() = this.background(ThreadPalette.UserSlab, RoundedCornerShape(4.dp)).padding(horizontal = 12.dp, vertical = 9.dp)
/** Long text cut after [lines] with its toggle under it. Both are known in the first measure, so the block never shows a height it won't keep. */
@Composable private fun ThreadClamp(all: Boolean, lines: Int, modifier: Modifier, more: @Composable () -> Unit, text: @Composable () -> Unit) {
    val around = LocalThreadRoom.current
    val room = remember(around) { ThreadRoom(around) }
    Layout(listOf({ CompositionLocalProvider(LocalThreadRoom provides room, text) }, more), modifier.onPlaced { room.at = it }) { (texts, mores), constraints ->
        val open = constraints.copy(minWidth = 0, minHeight = 0, maxHeight = Constraints.Infinity)
        val body = texts.map { it.measure(open) }
        val height = body.sumOf { it.height }
        val limit = (22.sp * lines).roundToPx()
        val long = height > limit
        val shown = if (long && !all) limit else height
        room.height = if (long && !all) limit else ThreadRoom.ALL
        val toggle = if (long) mores.map { it.measure(open) } else emptyList()
        layout(maxOf(body.maxOfOrNull { it.width } ?: 0, toggle.maxOfOrNull { it.width } ?: 0), shown + toggle.sumOf { it.height }) {
            var y = 0
            for (p in body) { if (y < shown) p.placeWithLayer(0, y) { clip = true; shape = CutAt(shown.toFloat()) }; y += p.height }
            y = shown
            for (p in toggle) { p.place(0, y); y += p.height }
        }
    }
}
private class CutAt(val height: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density) = Outline.Rectangle(Rect(0f, 0f, size.width, minOf(size.height, height)))
}
private fun Modifier.promptWidth() = this.layout { measurable, constraints -> val cap = if (!constraints.hasBoundedWidth) constraints.maxWidth
    else (constraints.maxWidth * if (constraints.maxWidth.toDp() < NARROW_COLUMN) 0.9f else 0.8f).toInt()
    val p = measurable.measure(constraints.copy(minWidth = 0, maxWidth = cap))
    layout(p.width, p.height) { p.place(0, 0) }
}
@Composable internal fun MessageRow(m: ThreadItem.Message, page: ThreadPage) {
    val actionsKey = "msg.actions:" + m.id
    val actions = m.closes && page.open[actionsKey] == true
    val column = Modifier.fillMaxWidth().tagged(Tags.Worker.threadEntry(m.id)).then(if (m.closes) Modifier.clickable { page.flip(actionsKey, actions, m.key) } else Modifier)
    if (m.role == ThreadRole.User) Prompt(m, page, column, actions) else Column(column) {
        val files = LocalFilePreview.current
        // The same call draws a reply while it is written and after it is saved, so nothing is rebuilt when it lands.
        val written = page.stage.text(m.key)
        val blocks = written?.blocks ?: remember(m.text, files != null) { Markdown.parse(m.text, breaks = false, paths = files != null, math = true) }
        ThreadSelection { MarkdownBlocks(blocks, growing = written?.growing == true, shown = written?.let { it::shown }, onOpenPath = files?.let { it::open }, rich = true) }
        Disclosed(actions) { ThreadMessageActions(m.id, m.text, m.at, user = false, onQuote = page.quote, onRewind = null, modifier = Modifier.tagged(Tags.Worker.threadMessageActions(m.id))) }
    }
}
@Composable private fun Prompt(m: ThreadItem.Message, page: ThreadPage, modifier: Modifier, actions: Boolean) {
    val moreKey = "more:" + m.id
    val all = page.open[moreKey] == true
    val pictures = m.images.isNotEmpty() && LocalPictureSource.current != null
    Column(modifier, horizontalAlignment = Alignment.End) {
        if (pictures) ThreadPictures(m.images, "Picture you sent", null, end = true)
        if (pictures && m.text.isNotBlank()) Spacer(Modifier.height(8.dp))
        if (!pictures || m.text.isNotBlank()) ThreadClamp(
            all, USER_LINES, Modifier.promptWidth().userBlock(),
            more = {
                Row(Modifier.clip(RoundedCornerShape(3.dp)).disclosure(all) { page.flip(moreKey, all, m.key) }.tagged(Tags.Worker.threadMore(m.id)).heightIn(min = ThreadLine).padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(if (all) "SHOW LESS" else "SHOW ALL", style = LocalOfficeType.current.eyebrow.copy(color = ThreadPalette.Text))
                    Icon(OfficeIcons.Chevron, null, Modifier.padding(start = 6.dp).size(13.dp).rotate(if (all) -90f else 90f), tint = ThreadPalette.TextSecondary)
                }
            },
        ) { ThreadSelection { MarkdownText(m.text, surface = ThreadPalette.UserSlab, breaks = true) } }
        Disclosed(actions) {
            val rewind = page.rewind
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) { ThreadMessageActions(m.id, m.text, m.at, user = true, onQuote = null, onRewind = rewind?.let { { it(m.id) } }, modifier = Modifier.tagged(Tags.Worker.threadMessageActions(m.id))) }
        }
    }
}
@Composable internal fun NoticeRow(item: ThreadItem.Notice, page: ThreadPage) {
    val n = item.row
    val tag = Modifier.fillMaxWidth().tagged(Tags.Worker.threadEntry(n.id))
    when (n.tone) {
        NoticeTone.Attachment -> Box(tag, contentAlignment = if (n.role == ThreadRole.User) Alignment.CenterEnd else Alignment.CenterStart) {
            if (item.images.isNotEmpty() && LocalPictureSource.current != null) ThreadPictures(item.images, if (n.role == ThreadRole.User) "Picture you sent" else "Picture from ${page.workerName}", null, end = n.role == ThreadRole.User) else Text(n.text, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary))
        }
        NoticeTone.Danger -> Row(tag.panel(RoundedCornerShape(4.dp), ThreadPalette.Danger.copy(alpha = 0.07f), ThreadPalette.Danger.copy(alpha = 0.3f)).padding(horizontal = 12.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) { Box(Modifier.size(6.dp).background(ThreadPalette.Danger, RoundedCornerShape(1.dp))); Spacer(Modifier.width(10.dp)); Text(n.text, style = MaterialTheme.typography.bodySmall, color = ThreadPalette.Danger) }
        NoticeTone.Quiet -> Row(tag.padding(vertical = 16.dp).then(if (n.text.startsWith("Compacted")) Modifier.tagged(Tags.Worker.THREAD_COMPACTION) else Modifier), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).height(1.dp).background(ThreadPalette.Border))
            Text(n.text, style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp, color = ThreadPalette.TextTertiary), textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 12.dp).weight(4f, fill = false))
            Box(Modifier.weight(1f).height(1.dp).background(ThreadPalette.Border))
        }
    }
}
