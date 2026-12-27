package ai.factory.droidoffice.ui.worker
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.*
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.node.*
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density

/** A place whose content is taller than it stands. Its lines of text are there whole or not at all, never cut through. */
@Stable internal class ThreadRoom(val around: ThreadRoom? = null) {
    var at: LayoutCoordinates? = null
    /** How much of the content fits; everything unless something is still missing. */
    var height by mutableIntStateOf(ALL)
    companion object { const val ALL = Int.MAX_VALUE }
}
internal val LocalThreadRoom = staticCompositionLocalOf<ThreadRoom?> { null }

/** One text as it was laid out, to find out what of it can be drawn. */
@Stable internal class ThreadLines {
    var layout: TextLayoutResult? = null
        private set
    val laid: (TextLayoutResult) -> Unit = { layout = it }
    /** The line on which the first [count] characters end; -1 for none. */
    fun line(count: Int): Int {
        val text = layout ?: return -1
        return if (count <= 0) -1 else text.getLineForOffset((count - 1).coerceAtMost(text.layoutInput.text.length))
    }
    fun bottom(line: Int): Float = if (line < 0) 0f else layout?.getLineBottom(line) ?: 0f
    /** How many lines stand with all their ink above [y]. */
    fun fitting(y: Float): Int {
        val text = layout ?: return 0
        val below = with(text.layoutInput.density) { text.layoutInput.style.fontSize.toPx() } * DESCENT
        var last = text.lineCount
        while (last > 0 && minOf(text.getLineBottom(last - 1), text.getLineBaseline(last - 1) + below) > y) last--
        return last
    }
    private companion object { const val DESCENT = 0.28f }
}
/** Draws the lines of a text that fit in the [room] around it, and of them the first characters, as many as [count] tells. */
internal fun Modifier.wholeLines(lines: ThreadLines, room: ThreadRoom?, count: (() -> Int)? = null): Modifier = this then LinesElement(lines, room, count)
/** Draws what stands above [bottom], which can move without anything being composed or laid out again. */
internal fun Modifier.downTo(bottom: Density.() -> Float): Modifier = this.drawWithContent {
    val to = bottom()
    if (to >= size.height) drawContent() else if (to > 0f) clipRect(-size.width, 0f, size.width * 2, to) { this@drawWithContent.drawContent() }
}

private data class LinesElement(val lines: ThreadLines, val room: ThreadRoom?, val count: (() -> Int)?) : ModifierNodeElement<LinesNode>() {
    override fun create() = LinesNode(lines, room, count)
    override fun update(node: LinesNode) { node.lines = lines; node.room = room; node.count = count; node.invalidateDraw() }
    override fun InspectorInfo.inspectableProperties() { name = "wholeLines" }
}
private class LinesNode(var lines: ThreadLines, var room: ThreadRoom?, var count: (() -> Int)?) : Modifier.Node(), DrawModifierNode, LayoutAwareModifierNode {
    private var place: LayoutCoordinates? = null
    override fun onPlaced(coordinates: LayoutCoordinates) { place = coordinates }
    override fun ContentDrawScope.draw() {
        val text = lines.layout ?: return drawContent()
        val length = text.layoutInput.text.length
        val shown = count?.invoke() ?: length
        var fits = Float.MAX_VALUE
        var outer = room
        while (outer != null) {
            val height = outer.height
            val at = outer.at
            val own = place
            if (height != ThreadRoom.ALL && at?.isAttached == true && own?.isAttached == true) fits = minOf(fits, height - at.localPositionOf(own, Offset.Zero).y)
            outer = outer.around
        }
        if (shown >= length && fits >= size.height) return drawContent()
        val whole = lines.fitting(fits)
        val last = if (shown >= length) text.lineCount else lines.line(shown)
        if (whole <= last || shown >= length) return part(0f, lines.bottom(minOf(whole, last) - 1), size.width * 2)
        // The last word's ink can lean into the space after it.
        var end = shown
        while (end < length && text.layoutInput.text[end].isWhitespace()) end++
        part(0f, lines.bottom(last - 1), size.width * 2)
        part(lines.bottom(last - 1), lines.bottom(last), if (end >= length || text.getLineForOffset(end) > last) size.width * 2 else text.getHorizontalPosition(end, usePrimaryDirection = true))
    }
    private fun ContentDrawScope.part(top: Float, bottom: Float, right: Float) { if (bottom > top) clipRect(-size.width, top, right, bottom) { this@part.drawContent() } }
}
