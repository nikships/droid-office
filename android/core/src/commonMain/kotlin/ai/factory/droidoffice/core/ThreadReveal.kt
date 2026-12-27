package ai.factory.droidoffice.core

/** Markdown cut off anywhere, made to read as what it is becoming instead of as loose punctuation. */
object MarkdownTail {
    private val markerOnly = Regex("""^\s*(?:[-*+]|\d+[.)]?|#{1,6}|>|=+|-{2,}|`{1,2}|~{1,2})\s*$""")
    private val delimiterRow = Regex("""^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$""")
    private val fence = Regex("""^\s{0,3}(`{3,}|~{3,})(.*)$""")
    private val fenceMarks = Regex("""^\s*[`~]+\s*$""")
    private val escaped = Regex("""\\.""")
    private val tableRow = Regex("""^\s*\|""")
    private val blockStart = Regex("""^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s""")
    private const val ENOUGH_ROWS = 4

    fun close(source: String): String {
        val lines = source.split('\n')
        val last = lines.last()
        val rest = lines.dropLast(1)
        if (inFence(rest)) return if (fenceMarks.matches(last)) rest.joinToString("\n") else source
        if (lines.size > 1 && (fence.matches(last) || markerOnly.matches(last))) return close(rest.joinToString("\n"))
        if (fence.matches(last) || markerOnly.matches(last)) return ""
        if (tableRow.containsMatchIn(last) || (last.isEmpty() && rest.lastOrNull()?.let(tableRow::containsMatchIn) == true)) {
            var start = lines.size - if (last.isEmpty()) 2 else 1
            while (start > 0 && tableRow.containsMatchIn(lines[start - 1])) start--
            var rows = lines.drop(start).filter { it.isNotEmpty() }
            if (rows.size > 2 && last.isNotEmpty() && !(last.replace(escaped, "").trimEnd().endsWith('|') && cells(last) == cells(rows[0]))) rows = rows.dropLast(1)
            // A table that can still grow waits until enough of it is known to size its columns.
            val table = rows.size >= 2 + ENOUGH_ROWS && delimiterRow.matches(rows[1]) && cells(rows[1]) == cells(rows[0])
            return (lines.take(start) + if (table) rows else emptyList()).joinToString("\n")
        }
        var start = lines.size - 1
        while (start > 0 && lines[start - 1].isNotBlank() && !fence.matches(lines[start - 1]) && !blockStart.containsMatchIn(lines[start])) start--
        return (lines.take(start) + closeInline(lines.drop(start).joinToString("\n"))).joinToString("\n")
    }

    private fun cells(row: String) = row.replace(escaped, "").trim().removePrefix("|").removeSuffix("|").split('|').size

    private fun inFence(lines: List<String>): Boolean {
        var open = ""
        for (line in lines) {
            val (mark, info) = fence.find(line)?.destructured ?: continue
            if (open.isEmpty()) open = mark else if (mark[0] == open[0] && mark.length >= open.length && info.isBlank()) open = ""
        }
        return open.isNotEmpty()
    }

    /** Closes emphasis and code left open at the end, and holds back a link that isn't whole. */
    private fun closeInline(text: String): String {
        val open = ArrayList<String>()
        var link = -1
        var i = 0
        while (i < text.length) {
            val c = text[i]
            if (c == '\\') { i += 2; continue }
            if (open.lastOrNull() == "`") { if (c == '`') open.removeAt(open.lastIndex); i++; continue }
            if (c == '`') { if (text.substring(i + 1).isBlank()) return closeInline(text.substring(0, i)); open += "`"; i++; continue }
            when {
                c == '[' -> link = i
                c == ']' && i + 1 < text.length && text[i + 1] != '(' -> link = -1
                c == ')' -> link = -1
            }
            val mark = listOf("**", "~~", "__", "*").firstOrNull { text.startsWith(it, i) }
            if (mark == null) { i++; continue }
            val after = i + mark.length
            when {
                open.lastOrNull() == mark && i > 0 && !text[i - 1].isWhitespace() -> open.removeAt(open.lastIndex)
                after < text.length && !text[after].isWhitespace() -> open += mark
                after >= text.length -> return closeInline(text.substring(0, i))
            }
            i = after
        }
        if (link >= 0) return closeInline(text.substring(0, link))
        return if (open.isEmpty()) text else text.trimEnd() + open.asReversed().joinToString("")
    }
}
/** Parses Markdown that grows at its end: finished blocks are kept as they are and only the open end is read again. */
class MarkdownStream(private val breaks: Boolean = false, private val paths: Boolean = false, private val math: Boolean = false) {
    private var done = ""
    private var blocks = emptyList<Markdown.Block>()

    fun parse(source: String, complete: Boolean = false): List<Markdown.Block> {
        val text = source.replace("\r\n", "\n")
        if (!text.startsWith(done)) { done = ""; blocks = emptyList() }
        val cut = finished(text, done.length)
        if (cut > done.length) { blocks = blocks + read(text.substring(done.length, cut)); done = text.substring(0, cut) }
        if (cut == text.length) return blocks
        val rest = text.substring(cut)
        return blocks + read(if (complete) rest else MarkdownTail.close(rest))
    }

    private fun read(text: String) = Markdown.parse(text, breaks, paths, math)

    /** The end of the last blank line after which nothing earlier can change: outside a fence, before any math or widget. */
    private fun finished(text: String, from: Int): Int {
        var cut = from
        var at = from
        var fence: String? = null
        while (at < text.length) {
            val end = text.indexOf('\n', at)
            if (end < 0) break
            val line = text.substring(at, end)
            val bare = line.trimStart()
            val open = fence
            when {
                open != null -> if (bare.startsWith(open)) fence = null
                bare.startsWith("```") || bare.startsWith("~~~") -> fence = bare.takeWhile { it == bare[0] }
                '$' in line || "\\[" in line || "\\(" in line || "<json-render" in line -> return cut
                line.isBlank() -> cut = end + 1
            }
            at = end + 1
        }
        return cut
    }
}

/**
 * Paces text that is still being written. The office sends a few updates a second; this shows them as an
 * even flow of whole words, measured in characters as they are read rather than as Markdown source.
 */
class ThreadReveal {
    private var blocks = emptyList<Markdown.Block>()
    private var sizes = IntArray(0)
    private var total = 0
    private var at = 0.0
    private var rate = 0.0
    private var complete = false
    /** How far the text shows: the first [full] blocks, and [part] characters of the one after them. */
    data class Reach(val full: Int, val part: Int) {
        fun of(block: Int): Int = if (block < full) Int.MAX_VALUE else if (block == full) part else 0
        val none: Boolean get() = full == 0 && part == 0
    }
    var reach = Reach(0, 0)
        private set
    /** The text as far as it shows. */
    val visible: List<Markdown.Block> get() = blocks.take(reach.full) + if (reach.part == 0) emptyList() else listOf(cut(blocks[reach.full], reach.part))
    val settled: Boolean get() = at >= total

    /** While the text isn't [complete] its last word may be cut short, so it waits for the space after it. */
    fun set(next: List<Markdown.Block>, complete: Boolean = false, within: Int = CATCH_UP_MS) {
        val reached = if (complete && !this.complete) reached(visible, next) else 0
        blocks = next
        this.complete = complete
        sizes = IntArray(next.size) { size(next[it]) }
        total = sizes.sum()
        at = at.coerceAtLeast(reached.toDouble()).coerceAtMost(total.toDouble())
        rate = (total - at) / within.coerceAtLeast(1)
        show()
    }
    fun skip() { at = total.toDouble(); show() }
    /** True when more of the text shows than before. It goes no further than [most] characters. */
    fun advance(ms: Double, most: Int = Int.MAX_VALUE): Boolean {
        if (settled) return false
        at = maxOf(at, (at + rate * ms).coerceAtMost(minOf(total, most).toDouble()))
        if (total - at < 0.01) at = total.toDouble()
        return show()
    }
    private fun show(): Boolean {
        var left = at.toInt()
        var full = 0
        while (full < blocks.size && left >= sizes[full] && (complete || full < blocks.lastIndex)) left -= sizes[full++]
        val part = blocks.getOrNull(full)?.let { boundary(it, left, !complete && full == blocks.lastIndex) } ?: 0
        val next = Reach(full, part)
        if (next == reach) return false
        reach = next
        return true
    }

    companion object {
        const val CATCH_UP_MS = 250
        const val DRAIN_MS = 80
        private const val LONGEST_WORD = 32

        /** How many rows of [table] show with [chars] of its characters, or null while not even its heading does. */
        fun rows(table: Markdown.Block.Table, chars: Int): Int? {
            var used = length(table.header.flatten())
            if (chars < used || chars == 0) return null
            return table.rows.takeWhile { row -> used += length(row.flatten()); used <= chars }.size
        }
        fun size(block: Markdown.Block): Int = when (block) {
            is Markdown.Block.Heading -> length(block.spans)
            is Markdown.Block.Paragraph -> length(block.spans)
            is Markdown.Block.Item -> length(block.spans) + 1
            is Markdown.Block.Quote -> length(block.spans)
            is Markdown.Block.Alert -> block.paragraphs.sumOf(::length) + 1
            is Markdown.Block.Code -> block.text.length + 1
            is Markdown.Block.Table -> length(block.header.flatten()) + block.rows.sumOf { length(it.flatten()) } + 1
            is Markdown.Block.Widget, is Markdown.Block.Math, is Markdown.Block.Image, is Markdown.Block.Video, Markdown.Block.Rule -> 1
        }
        private fun length(spans: List<Markdown.Span>) = spans.sumOf { it.text.length }
        private fun text(block: Markdown.Block): String? = when (block) {
            is Markdown.Block.Heading -> block.spans.joinToString("") { it.text }
            is Markdown.Block.Paragraph -> block.spans.joinToString("") { it.text }
            is Markdown.Block.Item -> block.spans.joinToString("") { it.text }
            is Markdown.Block.Quote -> block.spans.joinToString("") { it.text }
            is Markdown.Block.Code -> block.text
            else -> null
        }
        /**
         * Where [next] shows no less than [shown] did. The two can differ in marks and spaces, and a table read off
         * the terminal can lack words, so both the letters shown and the place among the blocks count.
         */
        private fun reached(shown: List<Markdown.Block>, next: List<Markdown.Block>): Int {
            var left = shown.sumOf(::letters)
            var at = 0
            for (block in next) {
                val own = letters(block)
                if (own > left) { at += within(block, left); break }
                left -= own
                at += size(block)
            }
            val last = shown.lastOrNull() ?: return at
            val same = next.getOrNull(shown.lastIndex)?.takeIf { it::class == last::class } ?: return at
            val rows = if (last is Markdown.Block.Table && same is Markdown.Block.Table) length(same.header.flatten()) + same.rows.take(last.rows.size).sumOf { length(it.flatten()) } else within(same, letters(last))
            return maxOf(at, next.take(shown.lastIndex).sumOf(::size) + rows)
        }
        /** Where [block] has shown [count] letters and digits, with the marks that follow the last word, or it wouldn't be whole. */
        private fun within(block: Markdown.Block, count: Int): Int {
            if (count == 0) return 0
            val words = words(block)
            var left = count
            val last = words.indexOfFirst { if (it.isLetterOrDigit()) left--; left == 0 }
            if (last < 0) return size(block)
            return words.indexOfAny(charArrayOf(' ', '\n', '\t'), last).takeIf { it >= 0 } ?: words.length
        }
        private fun letters(block: Markdown.Block) = words(block).count(Char::isLetterOrDigit)
        private fun words(block: Markdown.Block): String = text(block) ?: when (block) {
            is Markdown.Block.Table -> (block.header + block.rows.flatten()).joinToString("") { cell -> cell.joinToString("") { it.text } }
            is Markdown.Block.Alert -> block.paragraphs.joinToString("") { spans -> spans.joinToString("") { it.text } }
            else -> ""
        }
        /** The end of the last whole word within [chars]. */
        private fun boundary(block: Markdown.Block, chars: Int, open: Boolean): Int {
            if (chars <= 0) return 0
            if (block is Markdown.Block.Table) {
                var used = length(block.header.flatten())
                if (chars < used) return 0
                for (row in block.rows) { val next = used + length(row.flatten()); if (next > chars) break; used = next }
                return used
            }
            val text = text(block) ?: return if (chars >= size(block)) size(block) else 0
            val most = chars.coerceAtMost(text.length)
            for (i in most downTo maxOf(1, most - LONGEST_WORD)) if (if (i == text.length) !open || text[i - 1].isWhitespace() else text[i].isWhitespace() || text[i - 1].isWhitespace()) return i
            return if (most < LONGEST_WORD) 0 else most
        }
        private fun cut(block: Markdown.Block, chars: Int): Markdown.Block = when (block) {
            is Markdown.Block.Heading -> block.copy(spans = cut(block.spans, chars))
            is Markdown.Block.Paragraph -> block.copy(spans = cut(block.spans, chars))
            is Markdown.Block.Item -> block.copy(spans = cut(block.spans, chars))
            is Markdown.Block.Quote -> block.copy(spans = cut(block.spans, chars))
            is Markdown.Block.Code -> block.copy(text = block.text.take(chars), open = true)
            is Markdown.Block.Table -> block.copy(rows = block.rows.take(rows(block, chars) ?: 0))
            else -> block
        }
        private fun cut(spans: List<Markdown.Span>, chars: Int): List<Markdown.Span> {
            val out = ArrayList<Markdown.Span>(spans.size)
            var left = chars
            for (span in spans) {
                if (left <= 0) break
                // A formula is one glyph run: it shows whole or not yet.
                if (span.text.length <= left) out += span else if (span.math == null) out += span.copy(text = span.text.take(left))
                left -= span.text.length
            }
            return out
        }
    }
}
