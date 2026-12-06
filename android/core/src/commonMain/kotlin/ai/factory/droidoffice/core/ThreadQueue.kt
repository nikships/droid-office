package ai.factory.droidoffice.core

import kotlin.time.Clock
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient

private fun nowMs(): Long = Clock.System.now().toEpochMilliseconds()

/**
 * The messages this phone sent to Droid's pending lists (steering mid-turn, queued after-turn),
 * held until the conversation shows them, as the web holds them (src/shared/thread-queue.ts).
 * Droid's own screen ([DroidQueue]) is what the thread shows: these only fill in the whole text of
 * a row Droid cut short, and stand in for it while the screen can't be read.
 */
class ThreadQueue(saved: String? = null) {
    @Serializable
    data class Prompt(
        val id: Int,
        val text: String,
        val hasImage: Boolean,
        val after: Long,
        val at: Long = 0,
        val group: String = "queued",
    ) {
        /** When Droid's queue last showed it on the screen. */
        @Transient var seen: Long = 0
        fun pendingGroup(): DroidQueue.Group = if (group == "steering") DroidQueue.Group.Steering else DroidQueue.Group.Queued
    }

    /** One message waiting for its turn, as the thread shows it. [preview] when only Droid's cut-short row is known. */
    data class Shown(val key: String, val text: String, val hasImage: Boolean, val preview: Boolean, val more: Int)

    @Serializable
    private data class Saved(val session: String?, val sequence: Long, val items: List<Prompt>, val consumed: List<String>)
    private var session: String? = null
    private var serial = 0
    private val consumed = HashSet<String>()
    var sequence: Long = -1
        private set
    var pending: List<Prompt> = emptyList()
        private set

    init {
        val state = saved?.takeIf { it.length <= 800_000 }?.let { runCatching { OfficeJson.decodeFromString(Saved.serializer(), it) }.getOrNull() }
        if (state != null) {
            session = state.session
            sequence = state.sequence
            pending = state.items.takeLast(32).filter { it.id > 0 && it.text.length <= 20_000 }
            serial = pending.maxOfOrNull { it.id } ?: 0
            consumed += state.consumed.takeLast(2000)
        }
    }

    fun snapshot(): String = OfficeJson.encodeToString(Saved.serializer(), Saved(session, sequence, pending, consumed.toList()))

    fun sent(
        text: String,
        hasImage: Boolean,
        after: Long = sequence,
        at: Long = nowMs(),
        group: DroidQueue.Group = DroidQueue.Group.Queued,
    ) {
        val groupName = if (group == DroidQueue.Group.Steering) "steering" else "queued"
        pending = (pending + Prompt(++serial, text, hasImage, after, at, groupName)).takeLast(32)
    }

    /** Forgets every message here, after Droid's queue was cleared. */
    fun clear() {
        pending = emptyList()
        consumed.clear()
    }

    private fun receiptId(key: String): Int? = key.takeIf { it.startsWith("sent:") }?.substring(5)?.toIntOrNull()?.takeIf { it > 0 }

    /** Drops only the exact local receipt (`sent:<id>`) after a confirmed delete or edit action. */
    fun removeKey(key: String) {
        val id = receiptId(key) ?: return
        pending = pending.filterNot { it.id == id }
        if (pending.isEmpty()) consumed.clear()
    }

    /** Moves only the exact local receipt (`sent:<id>`) into steering after a confirmed promote action. */
    fun promoteKey(key: String, now: Long = nowMs()) {
        val id = receiptId(key) ?: return
        pending = pending.map { p -> if (p.id == id) p.copy(group = "steering", at = now).also { it.seen = 0 } else p }
    }

    fun sync(sessionId: String?, entries: List<ThreadEntry>): List<Prompt> {
        if (sessionId != null && session != null && sessionId != session) {
            pending = emptyList()
            consumed.clear()
            sequence = -1
        }
        if (sessionId != null) session = sessionId
        for (entry in entries) sequence = maxOf(sequence, entry.seq)
        for (entry in entries.sortedBy { it.seq }) {
            if (entry.role != ThreadRole.User || entry.id in consumed) continue
            var matched = false
            for (start in pending.indices) {
                if (matched) break
                var joined = ""
                for (end in start until pending.size) {
                    val item = pending[end]
                    if (entry.seq <= item.after) break
                    // Droid can drain consecutive queued text sends as one user message, without a separator.
                    joined += item.text
                    // A prompt the office sent with pictures arrives as its own text, the pictures beside it (or alone).
                    val match = if (item.text.isNotEmpty()) entry.kind == ThreadKind.Text && entry.text?.trim() == joined
                    else start == end && item.hasImage &&
                        ((entry.kind == ThreadKind.Notice && entry.text == ThreadView.IMAGE_PLACEHOLDER) || (entry.kind == ThreadKind.Text && entry.text.isNullOrBlank() && entry.images.isNotEmpty()))
                    if (match) {
                        pending = pending.filterIndexed { index, _ -> index !in start..end }
                        consumed += entry.id
                        matched = true
                        break
                    }
                    if (item.text.isEmpty()) break
                }
            }
        }
        if (pending.isEmpty()) consumed.clear()
        return pending
    }

    /**
     * What waits in the queue now, oldest first. With Droid's queue read off the screen, its rows,
     * each with the whole text of the message here it previews, then messages sent too recently for
     * Droid to have drawn them. A message here that Droid hasn't shown for [GRACE_MS] has left the
     * queue, drained or cleared, and is forgotten. Without the screen ([droid] null), every message here.
     */
    fun shown(droid: List<DroidQueue.Row>?, now: Long = nowMs()): List<Shown> {
        fun own(p: Prompt) = Shown("sent:${p.id}", p.text, p.hasImage, preview = false, more = 0)
        if (droid == null) return pending.map(::own)
        val used = HashSet<Int>()
        val out = droid.mapIndexed { i, row ->
            val p = pending.firstOrNull { it.id !in used && DroidQueue.showsAs(row, it.text) }
            if (p == null) {
                Shown("droid:$i:${row.text}", row.text, hasImage = false, preview = row.cut || row.more > 0, more = row.more)
            } else {
                used += p.id
                p.seen = now
                own(p)
            }
        }.toMutableList()
        pending = pending.filter { it.id in used || now - maxOf(it.at, it.seen) < GRACE_MS }
        for (p in pending) if (p.id !in used) out += own(p)
        if (pending.isEmpty()) consumed.clear()
        return out
    }

    /**
     * Factory's pending messages panel: what Droid's screen shows as sent mid-turn (steering, read at
     * its next step) and, after it, what waits for the turn's end, each enriched with the whole text
     * sent from here when this phone sent it.
     */
    data class Panel(val steering: List<Item>, val queued: List<Item>, val moreSteering: Int = 0, val moreQueued: Int = 0, val review: Boolean = false) {
        /** [index] is its place in its [group], from 0, as Droid's queue review counts it. */
        data class Item(val key: String, val group: DroidQueue.Group, val index: Int, val text: String, val hasImage: Boolean, val preview: Boolean, val more: Int)
        val items get() = steering + queued
        val steeringTotal get() = steering.size + moreSteering
        val queuedTotal get() = queued.size + moreQueued
        val total get() = steeringTotal + queuedTotal
        val isEmpty get() = total == 0

        companion object {
            val EMPTY = Panel(emptyList(), emptyList())
        }
    }

    /** Reconciles both steering and queued rows off Droid's screen with local full-text receipts. */
    fun panel(droid: DroidQueue.PendingSnapshot?, now: Long = nowMs()): Panel {
        if (droid == null) {
            val steering = pending.filter { it.pendingGroup() == DroidQueue.Group.Steering }
                .mapIndexed { i, p -> Panel.Item("sent:${p.id}", DroidQueue.Group.Steering, i, p.text, p.hasImage, false, 0) }
            val queued = pending.filter { it.pendingGroup() == DroidQueue.Group.Queued }
                .mapIndexed { i, p -> Panel.Item("sent:${p.id}", DroidQueue.Group.Queued, i, p.text, p.hasImage, false, 0) }
            return Panel(steering, queued)
        }
        val used = HashSet<Int>()
        val updated = pending.toMutableList()
        val matchedIdx = IntArray(droid.items.size) { -1 }
        fun matchesRow(row: DroidQueue.Row, p: Prompt): Boolean =
            if (p.text.isNotEmpty()) DroidQueue.showsAs(row, p.text) else p.hasImage && IMAGE_ONLY_ROW.containsMatchIn(row.text)
        // Pass 1: reserve same-group matches across the entire snapshot so a terminal-origin row in one
        // group cannot steal a local receipt belonging to the other group.
        droid.items.forEachIndexed { i, entry ->
            val idx = updated.indexOfFirst { it.id !in used && it.pendingGroup() == entry.group && matchesRow(entry.row, it) }
            if (idx >= 0) {
                used += updated[idx].id
                matchedIdx[i] = idx
            }
        }
        // Pass 2: match remaining rows across groups only when the receipt's original group has no
        // collapsed overflow and the match is unique across both receipts and unmatched rows.
        val unmatchedRows = droid.items.indices.filter { matchedIdx[it] < 0 }
        for (i in unmatchedRows) {
            val entry = droid.items[i]
            val candidates = updated.indices.filter { idx ->
                val p = updated[idx]
                if (p.id in used) return@filter false
                val orig = p.pendingGroup()
                if ((orig == DroidQueue.Group.Steering && droid.moreSteering > 0) || (orig == DroidQueue.Group.Queued && droid.moreQueued > 0)) return@filter false
                matchesRow(entry.row, p)
            }
            if (candidates.size != 1) continue
            val candidateIdx = candidates[0]
            val candidate = updated[candidateIdx]
            val matchingRows = unmatchedRows.count { u -> matchesRow(droid.items[u].row, candidate) }
            if (matchingRows != 1) continue
            used += candidate.id
            matchedIdx[i] = candidateIdx
        }

        val steeringRaw = ArrayList<Panel.Item>()
        val queuedRaw = ArrayList<Panel.Item>()
        droid.items.forEachIndexed { i, entry ->
            val idx = matchedIdx[i]
            val item = if (idx >= 0) {
                val p = updated[idx]
                val nextGroup = if (entry.group == DroidQueue.Group.Steering) "steering" else "queued"
                val next = if (p.group != nextGroup) p.copy(group = nextGroup) else p
                next.seen = now
                updated[idx] = next
                Panel.Item("sent:${next.id}", entry.group, 0, next.text, next.hasImage, false, 0)
            } else {
                val prefix = if (entry.group == DroidQueue.Group.Steering) "steer" else "droid"
                Panel.Item("$prefix:$i:${entry.row.text}", entry.group, 0, entry.row.text, false, entry.row.cut || entry.row.more > 0, entry.row.more)
            }
            if (entry.group == DroidQueue.Group.Steering) steeringRaw += item else queuedRaw += item
        }
        pending = updated.filter { p ->
            if (p.id in used) return@filter true
            val g = p.pendingGroup()
            if (g == DroidQueue.Group.Steering && droid.moreSteering > 0) return@filter true
            if (g == DroidQueue.Group.Queued && droid.moreQueued > 0) return@filter true
            now - maxOf(p.at, p.seen) < GRACE_MS
        }
        // Only append unshown local receipts when Droid isn't collapsing overflow for that group;
        // otherwise those receipts are already counted in moreSteering / moreQueued.
        for (p in pending) {
            if (p.id in used) continue
            val g = p.pendingGroup()
            if (g == DroidQueue.Group.Steering && droid.moreSteering > 0) continue
            if (g == DroidQueue.Group.Queued && droid.moreQueued > 0) continue
            val item = Panel.Item("sent:${p.id}", g, 0, p.text, p.hasImage, false, 0)
            if (g == DroidQueue.Group.Steering) steeringRaw += item else queuedRaw += item
        }
        if (pending.isEmpty()) consumed.clear()
        return Panel(
            steering = steeringRaw.mapIndexed { i, it -> it.copy(index = i) },
            queued = queuedRaw.mapIndexed { i, it -> it.copy(index = i) },
            moreSteering = droid.moreSteering,
            moreQueued = droid.moreQueued,
            review = droid.reviewActive,
        )
    }

    companion object {
        /** How long a message sent to the queue shows without Droid's screen showing it: for Droid to draw it, or, once drained, for the conversation to pick it up. */
        const val GRACE_MS = 4_000L
        private val IMAGE_ONLY_ROW = Regex("""^Image 1: (?:/|[A-Za-z]:[\\/]).+""")
    }
}
