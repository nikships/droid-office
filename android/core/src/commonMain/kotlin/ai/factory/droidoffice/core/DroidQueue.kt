package ai.factory.droidoffice.core
object DroidQueue {
    data class Row(val text: String, val cut: Boolean, val more: Int)
    enum class Group { Steering, Queued }
    data class Pending(val group: Group, val row: Row)
    data class PendingSnapshot(val items: List<Pending>, val moreSteering: Int, val moreQueued: Int, val reviewActive: Boolean) {
        val queued get() = items.filter { it.group == Group.Queued }
        val steering get() = items.filter { it.group == Group.Steering }
        val total get() = items.size + moreSteering + moreQueued
    }
    const val CLEAR = "\u0018"
    private val BOX_BOTTOM = Regex("""^\s*╰─+╯\s*$""")
    private val BOX_TOP = Regex("""^\s*╭─+╮\s*$""")
    private val INPUT_ROW = Regex("""^\s*│\s?[>!]""")
    private val STEERING_HEADING = Regex("""^\s*Steering messages:\s*$""")
    private val HEADING = Regex("""^\s*Queued messages:\s*$""")
    private val HINT = Regex("""Ctrl\+X to clear queue""")
    private val REVIEW_HINT = Regex("""Enter send now(?:\s*·)?\s+Ctrl\+D delete|Esc/Ctrl\+R exit""")
    private val HINT_START = Regex("""^\s*(?:Ctrl\+R to modify|↑↓ scroll|Enter send now)""")
    private val HINT_END = Regex("""Ctrl\+X to clear queue\s*$|Esc/Ctrl\+R exit\s*$""")
    private val MORE_START = Regex("""^\s*\+\d+ more(?: steering| queued)?\s*$""")
    private val FRAME = Regex("[│╭╮╰╯─]")
    private val BUSY_TURN = Regex("""Press ESC to stop|Ctrl\+Enter to queue|^\s*[\u2800-\u28ff]\s.+\(P[\w ]*…\s*$""")
    private val MORE = Regex("""^(.*?)\s*\((\d+) more lines?\)$""")
    private val MORE_STEERING = Regex("""^\+(\d+) more steering items?$""")
    private val MORE_QUEUED = Regex("""^\+(\d+) more queued items?$""")
    private val WS = Regex("""\s+""")
    private const val REACH = 48
    private fun lines(screen: ScreenState) = screen.lines.map { row -> row.joinToString("") { it.text } }
    fun read(screen: ScreenState): List<Row>? = read(lines(screen))
    fun readPending(screen: ScreenState): PendingSnapshot? = readPending(lines(screen))
    private fun inputBox(rows: List<String>): IntRange? {
        val bottom = rows.indexOfLast { BOX_BOTTOM.matches(it) }
        if (bottom < 0) return null
        val top = (bottom - 1 downTo maxOf(0, bottom - 40)).firstOrNull { BOX_TOP.matches(rows[it]) } ?: return null
        return if ((top + 1 until bottom).any { INPUT_ROW.containsMatchIn(rows[it]) }) top..bottom else null
    }
    /** A narrow terminal breaks Droid's own lines anywhere. Puts the queue's counts and its hint back on one row each. */
    private fun unbroken(rows: List<String>): List<String> {
        val out = ArrayList<String>()
        var open = false
        for (row in rows) {
            val last = out.lastOrNull().orEmpty()
            if (row.isNotBlank() && !BOX_TOP.matches(row) && (open || MORE_START.matches(last))) out[out.lastIndex] = "${last.trimEnd()} ${row.trim()}"
            else { out += row; open = HINT_START.containsMatchIn(row) }
            if (open && (row.isBlank() || HINT_END.containsMatchIn(out.last()))) open = false
        }
        return out
    }
    /** Droid is at work when its busy line or the hint in its box says so, also when either is broken over rows. */
    private fun isBusy(rows: List<String>) =
        rows.any { BUSY_TURN.containsMatchIn(it) } || BUSY_TURN.containsMatchIn(words(rows.joinToString(" ") { it.replace(FRAME, " ") }))
    private fun isHint(row: String) = HINT.containsMatchIn(row) || REVIEW_HINT.containsMatchIn(row)
    private fun row(raw: String): Row? {
        var text = raw.trim().ifEmpty { return null }; var more = 0
        MORE.matchEntire(text)?.let { text = it.groupValues[1]; more = it.groupValues[2].toIntOrNull() ?: 0 }
        val cut = text.endsWith("…")
        if (cut) text = text.dropLast(1).trimEnd()
        return Row(text, cut, more)
    }
    fun read(screen: List<String>): List<Row>? {
        val rows = unbroken(screen)
        val box = inputBox(rows) ?: return null; val top = box.first; val bottom = box.last
        val heading = (top - 1 downTo maxOf(0, top - REACH)).firstOrNull { HEADING.matches(rows[it]) } ?: return emptyList()
        val hintEnd = (top - 1 downTo heading + 1).firstOrNull { isHint(rows[it]) }
            ?: return if (isBusy(rows.subList(heading + 1, bottom))) null else emptyList()
        if (!isBusy(rows.subList(hintEnd + 1, bottom))) return emptyList()
        var hint = hintEnd
        while (hint > heading + 1 && isHint(rows[hint - 1])) hint--
        return (heading + 1 until hint).mapNotNull { i -> rows[i].trim().takeUnless { MORE_QUEUED.matches(it) }?.let(::row) }
    }
    fun readPending(screen: List<String>): PendingSnapshot? {
        val rows = unbroken(screen)
        val box = inputBox(rows) ?: return null; val top = box.first; val bottom = box.last
        val none = PendingSnapshot(emptyList(), 0, 0, false)
        val hintEnd = (top - 1 downTo maxOf(0, top - REACH)).firstOrNull { isHint(rows[it]) } ?: -1
        if (hintEnd < 0) {
            val h = (top - 1 downTo maxOf(0, top - REACH)).firstOrNull { STEERING_HEADING.matches(rows[it]) || HEADING.matches(rows[it]) }
            return if (h != null && isBusy(rows.subList(h + 1, bottom))) null else none
        }
        if (!isBusy(rows.subList(hintEnd + 1, bottom))) return none
        var hint = hintEnd
        while (hint > 0 && isHint(rows[hint - 1])) hint--
        val start = (maxOf(0, top - REACH) until hint).firstOrNull { STEERING_HEADING.matches(rows[it]) || HEADING.matches(rows[it]) } ?: return none
        val items = ArrayList<Pending>()
        var group = if (STEERING_HEADING.matches(rows[start])) Group.Steering else Group.Queued
        var moreSteering = 0; var moreQueued = 0
        for (i in start until hint) {
            val raw = rows[i]
            when {
                STEERING_HEADING.matches(raw) -> group = Group.Steering
                HEADING.matches(raw) -> group = Group.Queued
                else -> {
                    val t = raw.trim()
                    MORE_STEERING.matchEntire(t)?.let { moreSteering = it.groupValues[1].toIntOrNull() ?: 0 }
                        ?: MORE_QUEUED.matchEntire(t)?.let { moreQueued = it.groupValues[1].toIntOrNull() ?: 0 }
                        ?: row(t)?.let { items += Pending(group, it) }
                }
            }
        }
        return PendingSnapshot(items, moreSteering, moreQueued, !HINT.containsMatchIn(rows[hintEnd]))
    }
    private fun words(s: String) = s.replace(WS, " ").trim()
    fun showsAs(row: Row, text: String): Boolean {
        val first = words(text.lineSequence().firstOrNull { it.isNotBlank() }.orEmpty())
        val shown = words(row.text)
        return if (shown.isEmpty()) first.isEmpty() else if (row.cut) first.startsWith(shown) else first == shown
    }
}
