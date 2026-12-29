package ai.factory.droidoffice.core

/**
 * One row of the Thread as the screen draws it. [key] is the row's identity for as long as it is on
 * screen: a pending block keeps its key when it becomes a saved entry, and nothing is keyed by its
 * text or its position. [gap] is the space above it, in dp.
 */
sealed interface ThreadItem {
    val key: String
    val gap: Int

    data class Message(
        override val key: String, override val gap: Int, val id: String, val role: ThreadRole, val text: String,
        val images: List<ThreadImage> = emptyList(), val at: Long? = null,
        /** Still being written, so its end is open. */
        val growing: Boolean = false,
        /** The last message of its side, which offers copy, quote and rewind. */
        val closes: Boolean = false,
    ) : ThreadItem
    data class Notice(override val key: String, override val gap: Int, val row: ThreadRow.Notice, val images: List<ThreadImage> = emptyList()) : ThreadItem
    data class Turn(override val key: String, override val gap: Int, val row: ThreadRow.Turn, val open: Boolean) : ThreadItem
    data class Thought(override val key: String, override val gap: Int, val id: String, val text: String, val tookMs: Long? = null, val depth: Int = 0) : ThreadItem
    data class Tool(
        override val key: String, override val gap: Int, val action: ThreadModelAction, val card: ThreadCardKind? = null,
        val entry: ThreadEntry? = null, val live: ToolCards.Live? = null, val worker: ThreadHandoff? = null, val depth: Int = 0,
        /** Which of the action's file changes this row is about. */
        val change: Int? = null,
    ) : ThreadItem
    data class Group(
        override val key: String, override val gap: Int, val action: String, val details: String, val open: Boolean,
        val failed: Int = 0, val settled: String? = null, val cards: Boolean = false, val depth: Int = 0, val office: Boolean = false,
        /** What the reader opens. Only a group of repeated commands, which stands in the first one's place under its key, has another [key]. */
        val id: String = key,
        val command: Boolean = false,
    ) : ThreadItem
}
/** The teammate a hand-off went to. */
data class ThreadHandoff(val id: String, val name: String)
/** What the one live line says. [said] is the latest sentence of [thought], the one that is growing. */
data class ThreadLiveLine(val kind: ThreadLive.PhaseKind, val label: String, val said: String? = null, val thought: String? = null) {
    /** The turn row above already says that it works. */
    val saysNothing get() = kind == ThreadLive.PhaseKind.Working && label == "Working"
}

object ThreadList {
    const val TURN_GAP = 8
    const val STEP_GAP = 8
    const val REPLY_GAP = 12
    const val PROMPT_GAP = 28
    const val NOTICE_GAP = 16
    const val HIRED = "hired"
    /** The turn of a prompt that is still on its way. */
    private val OPENING = ThreadRow.Turn("turn:opening", 0, 0, "opening", current = true, label = "Working", steps = 0, failed = 0)
    private fun turnKey(prompt: String) = "turn:$prompt"

    class Source(
        val rows: List<ThreadRow>,
        val entries: Map<String, ThreadEntry>,
        val live: ThreadLive? = null,
        val adopted: Map<String, String> = emptyMap(),
        val open: (String) -> Boolean? = { null },
        /** Settled turns fold under their row; off, every step stays on the page. */
        val folds: Boolean = true,
        /** What the worker was hired to do, for the moment before the office's first message says so itself. */
        val hired: String? = null,
        /** The entry that prompt was saved as. */
        val hiredAs: String? = null,
        val worker: (ThreadDelegationMeta) -> ThreadHandoff? = { null },
    )

    fun turnOpen(turn: ThreadRow.Turn, open: (String) -> Boolean?, folds: Boolean): Boolean = open(turn.id) ?: !folds

    fun build(s: Source): List<ThreadItem> {
        val out = ArrayList<ThreadItem>()
        val turns = s.rows.filterIsInstance<ThreadRow.Turn>().associateBy { it.turnId }
        val closing = closing(s.rows, s.live)
        val first = s.rows.firstOrNull { it is ThreadRow.Message && it.role == ThreadRole.User }?.id
        fun place(id: String) = if (id == (s.hiredAs ?: first.takeIf { s.hired != null })) HIRED else s.adopted[id] ?: id
        for (row in s.rows) when (row) {
            is ThreadRow.Message -> {
                val entry = s.entries[row.id]
                out += ThreadItem.Message(place(row.id), gap(out, row.role), row.id, row.role, entry?.text.orEmpty(), entry?.images.orEmpty(), entry?.at, closes = row.role == ThreadRole.User || row.id in closing)
            }
            is ThreadRow.Notice -> out += ThreadItem.Notice(row.id, NOTICE_GAP, row, s.entries[row.id]?.images.orEmpty())
            is ThreadRow.Turn -> out += ThreadItem.Turn(place(row.turnId).let { if (it == row.turnId) row.id else turnKey(it) }, TURN_GAP, row, turnOpen(row, s.open, s.folds))
            is ThreadRow.Activity -> {
                val turn = row.turn?.let { turns[it.id] }
                activity(row, s, out, ::place, shown = turn == null || turnOpen(turn, s.open, s.folds))
            }
        }
        val prompt = s.live?.prompt ?: s.hired?.takeIf { first == null }?.let { ThreadLive.Prompt(HIRED, it, 0) }
        if (prompt != null) {
            val key = if (s.hired != null && first == null) HIRED else prompt.id
            out += ThreadItem.Message(key, gap(out, ThreadRole.User), prompt.id, ThreadRole.User, prompt.text)
            out += ThreadItem.Turn(turnKey(key), TURN_GAP, OPENING, open = !s.folds)
        }
        val folded = s.rows.any { it is ThreadRow.Turn && it.current && !turnOpen(it, s.open, s.folds) }
        for (p in s.live?.pending.orEmpty()) {
            if (p.text.isBlank()) continue
            when (p.kind) {
                ThreadLive.PendingKind.Text -> out += ThreadItem.Message(p.id, gap(out, ThreadRole.Assistant), p.id, ThreadRole.Assistant, p.text, growing = p.until == null)
                // The live line speaks for a thought until it is finished.
                ThreadLive.PendingKind.Thinking -> p.until?.takeUnless { folded }?.let { out += ThreadItem.Thought(p.id, stepGap(out), p.id, p.text, (it - p.since).coerceAtLeast(0)) }
            }
        }
        return out
    }

    /** [next] with every row that didn't change handed back as the one already on screen, so drawing can skip it. */
    fun reuse(before: List<ThreadItem>, next: List<ThreadItem>): List<ThreadItem> {
        if (before.isEmpty()) return next
        val held = before.associateBy { it.key }
        var same = before.size == next.size
        val out = next.mapIndexed { i, item -> (held[item.key]?.takeIf { it == item } ?: item).also { if (same && it !== before[i]) same = false } }
        return if (same) before else out
    }

    private fun closing(rows: List<ThreadRow>, live: ThreadLive?): Set<String> {
        val out = HashSet<String>()
        var last: String? = null
        for (row in rows) if (row is ThreadRow.Message) {
            if (row.role == ThreadRole.User) { last?.let(out::add); last = null } else last = row.id
        }
        if (live?.pending.orEmpty().none { it.kind == ThreadLive.PendingKind.Text }) last?.let(out::add)
        return out
    }

    private fun gap(out: List<ThreadItem>, role: ThreadRole): Int = when {
        role != ThreadRole.User -> REPLY_GAP
        out.isEmpty() || (out.lastOrNull() as? ThreadItem.Message)?.role == ThreadRole.User -> 8
        else -> PROMPT_GAP
    }

    private fun stepGap(out: List<ThreadItem>): Int = if (out.lastOrNull() is ThreadItem.Message) STEP_GAP else 0

    private fun activity(row: ThreadRow.Activity, s: Source, out: MutableList<ThreadItem>, place: (String) -> String, shown: Boolean) {
        val tools = HashMap<String, Pair<ThreadBlock.Tools, ThreadModelAction>>()
        val thoughts = HashMap<String, ThreadBlock.Thought>()
        for (block in row.blocks) when (block) {
            is ThreadBlock.Thought -> thoughts[block.id] = block
            is ThreadBlock.Tools -> for (action in block.actions) tools[action.id] = block to action
        }
        fun tool(id: String, depth: Int = 0, key: String = id) {
            val (block, action) = tools[id] ?: return
            val card = action.card ?: block.card
            val changes = action.changes.orEmpty().size.takeIf { card == ThreadCardKind.Change } ?: 0
            for (change in 0 until maxOf(1, changes)) out += ThreadItem.Tool(
                if (changes > 1) "$key:$change" else key, stepGap(out), action, card, s.entries[action.id],
                if (action.state == ActivityState.Working) s.live?.let { ToolCards.live(it.tools, action.id) } else null,
                action.delegation?.let(s.worker), depth, change.takeIf { changes > 0 },
            )
        }
        fun thought(id: String, depth: Int = 0) {
            val block = thoughts[id] ?: return
            val entry = s.entries[id]
            out += ThreadItem.Thought(place(id), stepGap(out), id, ThreadView.thought(block, entry), entry?.tookMs, depth)
        }
        if (!shown) { row.turn?.pinned?.forEach { tool(it) }; return }
        fun group(id: String, action: String, details: String, open: Boolean, failed: Int = 0, settled: String? = null, cards: Boolean = true, office: Boolean = false, children: () -> Unit) {
            val isOpen = s.open(id) ?: open
            out += ThreadItem.Group(id, stepGap(out), action, details, isOpen, failed, settled, cards, office = office)
            if (isOpen) children()
        }
        fun summary(id: String, label: String, open: Boolean, failed: Int, settled: String?, actions: List<String>) {
            val (verb, rest) = ToolCards.splitSummary(label)
            group(id, verb, rest, open, failed, settled) { actions.forEach { tool(it, 1) } }
        }
        fun repeat(seg: ThreadSegment.Repeat) {
            val first = seg.actionIds.firstOrNull() ?: return
            // A call the reader opened stays where it is: its repeats join it once it is closed.
            if (s.open(seg.id) == null && seg.actionIds.any { s.open(it) == true }) { seg.actionIds.forEach { tool(it) }; return }
            val isOpen = s.open(seg.id) ?: seg.open
            out += ThreadItem.Group(first, stepGap(out), seg.summaries.joinToString(" → "), "× ${seg.times}", isOpen, seg.failed, cards = true, id = seg.id, command = true)
            if (isOpen) seg.actionIds.forEach { tool(it, 1, if (it == first) "${seg.id}:first" else it) }
        }
        val segments = (if (s.folds) row.stepSegments else emptyList()).ifEmpty { row.segments }
        if (segments.isEmpty()) for (block in row.blocks) when (block) {
            is ThreadBlock.Thought -> thought(block.id)
            is ThreadBlock.Tools -> block.actions.forEach { tool(it.id) }
        }
        for (seg in segments) when (seg) {
            is ThreadSegment.Thought -> thought(seg.blockId)
            is ThreadSegment.Tool -> tool(seg.actionId)
            is ThreadSegment.Explore -> if (seg.actionIds.firstOrNull()?.let { tools[it]?.second?.officeTool } != null) {
                val failed = seg.actionIds.count { tools[it]?.second?.state == ActivityState.Failed }
                group(seg.id, seg.action, seg.details, seg.open, failed, if (seg.live) "Running" else null, office = true) { seg.actionIds.forEach { tool(it, 1) } }
            } else group(seg.id, seg.action, seg.details, seg.open, cards = false) {
                for (id in seg.blockIds) if (id in thoughts) thought(id, 1) else row.blocks.firstOrNull { it.id == id }?.let { block ->
                    (block as ThreadBlock.Tools).actions.forEach { if (seg.actionIds.isEmpty() || it.id in seg.actionIds) tool(it.id, 1) }
                }
            }
            is ThreadSegment.Repeat -> repeat(seg)
            is ThreadSegment.Tasks -> summary(seg.id, seg.label, seg.open, seg.failed, "${seg.settled}/${seg.actionIds.size}", seg.actionIds)
            is ThreadSegment.Step -> group(seg.id, seg.label, "", seg.open, seg.failed) { seg.actionIds.forEach { tool(it, 1) } }
        }
    }

    /** Turn rows that were running in [before] and have settled in [after]. */
    fun settled(before: List<ThreadRow>, after: List<ThreadRow>): List<ThreadRow.Turn> {
        val running = before.mapNotNullTo(HashSet()) { row -> (row as? ThreadRow.Turn)?.takeIf { it.current }?.id }
        return if (running.isEmpty()) emptyList() else after.filterIsInstance<ThreadRow.Turn>().filter { !it.current && it.id in running }
    }

    /** Whether the reader opened anything inside [turn], which must then not fold under them. */
    fun touched(rows: List<ThreadRow>, turn: ThreadRow.Turn, adopted: Map<String, String>, open: Set<String>): Boolean {
        if (open.isEmpty()) return false
        val own = HashSet<String>()
        for (row in rows) if (row is ThreadRow.Activity && row.turn?.id == turn.turnId) {
            for (block in row.blocks) { own += adopted[block.id] ?: block.id; if (block is ThreadBlock.Tools) block.actions.mapTo(own) { it.id } }
            (row.segments + row.stepSegments).mapTo(own) { it.id }
        }
        // A change in a patch is opened as "<action>:<index>".
        return open.any { it in own || it.substringBeforeLast(':') in own }
    }

    fun line(live: ThreadLive?): ThreadLiveLine? {
        val phase = live?.phase ?: return ThreadLiveLine(ThreadLive.PhaseKind.Working, "Working").takeIf { live?.prompt != null }
        if (phase.kind != ThreadLive.PhaseKind.Thinking) return ThreadLiveLine(phase.kind, phase.label)
        val last = live.pending.lastOrNull() ?: return ThreadLiveLine(phase.kind, phase.label)
        if (last.kind == ThreadLive.PendingKind.Text) return ThreadLiveLine(ThreadLive.PhaseKind.Working, "Working")
        val said = if (last.until == null) latestSentence(last.text).ifEmpty { null } else null
        return ThreadLiveLine(phase.kind, phase.label, said, thought = last.id.takeIf { last.until == null })
    }

    private val part = Regex("""\n\s*\n|\n(?=\s*(?:[-*+>]|\d+[.)]|#{1,6})\s)""")
    private val lineMarker = Regex("""^\s*(?:[-*+>]|\d+[.)]|#{1,6})\s+""")
    private val emphasis = Regex("[*_`]+")
    private val space = Regex("""\s+""")
    private val sentenceEnd = Regex("""(?<=[.!?:])\s+""")
    /** The sentence a growing thought has reached, up to its last whole word and without its Markdown. One that still grows counts once there is enough of it to read. */
    fun latestSentence(text: String): String {
        val whole = if (text.lastOrNull()?.let { it.isWhitespace() || it in ".!?:;,)" } != false) text else text.dropLastWhile { !it.isWhitespace() }
        val sentences = whole.split(part).takeLast(3).flatMap { it.replace(lineMarker, "").replace(emphasis, "").replace(space, " ").trim().split(sentenceEnd) }.filter { it.isNotEmpty() }
        val newest = sentences.lastOrNull().orEmpty()
        return if (newest.length < 24 && newest.lastOrNull() !in listOf('.', '!', '?', ':')) sentences.getOrNull(sentences.size - 2).orEmpty() else newest
    }
}
