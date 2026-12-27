package ai.factory.droidoffice.core
import kotlinx.serialization.json.*
import kotlin.uuid.Uuid
enum class ThreadRole(val wire: String) {
    User("user"), Assistant("assistant"), System("system");
    companion object { fun of(wire: String?) = entries.firstOrNull { it.wire == wire } }
}
enum class ThreadKind(val wire: String) {
    Text("text"), Tool("tool"), Thinking("thinking"), Notice("notice"), Todo("todo");
    companion object { fun of(wire: String?) = entries.firstOrNull { it.wire == wire } }
}
data class ThreadImage(val id: String, val type: String, val width: Int? = null, val height: Int? = null) {
    companion object {
        private val TYPES = setOf("image/png", "image/jpeg", "image/gif", "image/webp")
        fun of(e: JsonElement): ThreadImage? {
            val o = e as? JsonObject ?: return null
            val id = (o["id"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() } ?: return null
            val type = (o["type"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it in TYPES } ?: return null
            fun side(k: String) = (o[k] as? JsonPrimitive)?.longOrNull?.takeIf { it in 1..65_535 }?.toInt()
            val w = side("width"); val h = side("height")
            return if (w != null && h != null) ThreadImage(id, type, w, h) else ThreadImage(id, type)
        }
    }
}
data class ThreadEntry(
    val id: String, val seq: Long, val role: ThreadRole, val kind: ThreadKind, val text: String? = null,
    val name: String? = null, val input: String? = null, val output: String? = null, val error: Boolean = false,
    val resultSeq: Long? = null, val images: List<ThreadImage> = emptyList(), val at: Long? = null,
    val doneAt: Long? = null, val tookMs: Long? = null, val child: String? = null, val scriptId: String? = null,
    val stepId: String? = null, val stepText: String? = null,
) {
    companion object {
        fun of(e: JsonElement): ThreadEntry? {
            val o = e as? JsonObject ?: return null
            return ThreadEntry(
                id = o.str("id")?.takeIf { it.isNotEmpty() } ?: return null,
                seq = o.long("seq") ?: return null,
                role = ThreadRole.of(o.str("role")) ?: return null,
                kind = ThreadKind.of(o.str("kind")) ?: return null,
                text = o.str("text"), name = o.str("name"), input = o.str("input"), output = o.str("output"),
                error = (o["error"] as? JsonPrimitive)?.booleanOrNull ?: false, resultSeq = o.long("resultSeq"),
                images = (o["images"] as? JsonArray)?.mapNotNull(ThreadImage::of)?.take(16).orEmpty(),
                at = o.long("at")?.takeIf { it > 0 }, doneAt = o.long("doneAt")?.takeIf { it > 0 },
                tookMs = o.long("tookMs")?.takeIf { it >= 0 }, child = o.str("child")?.takeIf { it.isNotEmpty() },
                scriptId = o.str("scriptId")?.takeIf { it.isNotEmpty() }, stepId = o.str("stepId")?.takeIf { it.isNotEmpty() },
                stepText = o.str("stepText")?.takeIf { it.isNotEmpty() },
            )
        }
        private fun JsonObject.long(k: String) = (this[k] as? JsonPrimitive)?.let { it.longOrNull ?: it.contentOrNull?.toDoubleOrNull()?.toLong() }
        private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.content
    }
}
enum class ThreadPhase { Loading, Ready, Error, Unavailable }
data class ThreadState(
    val phase: ThreadPhase = ThreadPhase.Loading, val sessionId: String? = null,
    val entries: List<ThreadEntry> = emptyList(), val rows: List<ThreadRow> = emptyList(),
    val support: ThreadSupport = ThreadSupport.Supported, val hasMore: Boolean = false,
    val error: String? = null, val loadingEarlier: Boolean = false,
    val earlierError: String? = null, val newerTrimmed: Boolean = false,
    /** What the office last said about the running turn, computed from [entries]. */
    val live: ThreadLive? = null,
    /** Entries whose pending block was already on screen, by that block's id: they keep its place. */
    val adopted: Map<String, String> = emptyMap(),
)
class ThreadFeed(val workerId: String, private val prefix: String = Uuid.random().toString().take(8)) {
    var state = ThreadState()
        private set
    var needsFullRefresh = false
        private set
    val booting: Boolean get() = state.phase == ThreadPhase.Loading && (starting || heldNotReady != null)
    private data class Pending(val request: String, val at: Long, val before: Long? = null)
    private var count = 0; private var latest: Pending? = null; private var earlier: Pending? = null
    private var askedSince: Long? = null; private var answered = false; private var lastPage: ServerMsg.ThreadSnapshot? = null
    private var starting = false; private var startupUntil = 0L; private var heldNotReady: String? = null; private var loaded = false
    private var newest: Pair<String?, ThreadLive>? = null; private var heardAt = 0L
    /** Nothing arrived by itself for a while, so it is worth asking. While the office is pushing, a page it was asked for could only overtake the live state that belongs to it. */
    fun quiet(now: Long): Boolean = now - heardAt >= QUIET_MS
    private fun nextId() = "$prefix-${++count}"
    fun latestHave(sessionId: String? = state.sessionId): String? = if (needsFullRefresh || state.newerTrimmed || state.error != null || (sessionId != null && state.sessionId != sessionId)) null else lastPage?.rev
    fun latest(now: Long, sessionId: String? = state.sessionId): String? {
        if (sessionId != null && sessionId != state.sessionId) {
            latest = null; askedSince = null; lastPage = null; needsFullRefresh = false
            if (state.phase == ThreadPhase.Unavailable) state = state.copy(phase = ThreadPhase.Loading)
        }
        if (state.phase == ThreadPhase.Unavailable) return null
        latest?.let { if (now - it.at < RESEND_MS) return null }
        val id = nextId()
        latest = Pending(id, now)
        if (askedSince == null) askedSince = now
        armStartup(now)
        return id
    }
    fun startup(isStarting: Boolean, now: Long): Boolean {
        if (isStarting && startupUntil == 0L) startupUntil = Long.MAX_VALUE
        starting = isStarting
        if (!isStarting && startupUntil == Long.MAX_VALUE) startupUntil = now + STARTUP_GRACE_MS
        return releaseStartup(now)
    }
    fun earlier(now: Long): Pair<String, Long>? {
        val first = state.entries.firstOrNull() ?: return null
        if (!state.hasMore || earlier != null || state.phase != ThreadPhase.Ready) return null
        val id = nextId()
        earlier = Pending(id, now, first.seq)
        state = state.copy(loadingEarlier = true, earlierError = null)
        return id to first.seq
    }
    fun unsent(id: String) {
        if (latest?.request == id) latest = null
        if (earlier?.request == id) { earlier = null; state = state.copy(loadingEarlier = false, earlierError = "Couldn't reach the office.") }
    }
    fun tick(now: Long): Boolean {
        val before = state
        releaseStartup(now)
        val since = askedSince
        if (!answered && since != null && now - since >= UNAVAILABLE_MS && state.phase == ThreadPhase.Loading) { state = state.copy(phase = ThreadPhase.Unavailable); latest = null }
        earlier?.let {
            if (now - it.at >= RESEND_MS) { earlier = null; state = state.copy(loadingEarlier = false, earlierError = "The office didn't send the earlier messages.") }
        }
        return state != before
    }
    fun disconnected() {
        latest = null; askedSince = null; newest = null; heardAt = 0
        // What was written stays on the page; what the turn is doing is no longer known.
        state.live?.let { state = state.copy(live = it.copy(phase = null)) }
        if (earlier != null) { earlier = null; state = state.copy(loadingEarlier = false) }
    }
    fun backToLatest() {
        latest = null; earlier = null; lastPage = null; needsFullRefresh = false; heardAt = 0
        state = state.copy(phase = ThreadPhase.Loading, entries = emptyList(), rows = emptyList(), hasMore = false, error = null, loadingEarlier = false, earlierError = null, newerTrimmed = false)
    }
    fun retry() {
        latest = null; askedSince = null
        state = state.copy(phase = if (state.entries.isEmpty()) ThreadPhase.Loading else ThreadPhase.Ready, error = null, earlierError = null)
    }
    private var reopenedAt: Long? = 0L
    /**
     * Whether what arrives [now] happened before anybody looked, so that it is caught up with and not watched:
     * until a read that is out is answered or, when the phone held everything already, for the first moment.
     */
    fun behind(now: Long): Boolean = reopenedAt?.let { latest != null || now - it < CATCH_UP_MS } == true
    fun reopened(now: Long) { reopenedAt = now }
    /** Applies one message: a page and the live state it carries land in the same [state]. */
    fun receive(event: ServerMsg.ThreadEvent, now: Long = 0): Boolean {
        if (event.workerId != workerId) return false
        val before = state
        val taken = when (event) {
            is ServerMsg.ThreadLiveUpdate -> live(event.sessionId, event.live)
            is ServerMsg.ThreadMsg -> {
                val read = read(event, now)
                val session = when (event) { is ServerMsg.ThreadSnapshot -> event.sessionId; is ServerMsg.ThreadDelta -> event.sessionId }
                if (read) event.live?.let { live(session, it) }
                read
            }
        }
        if (taken && (event is ServerMsg.ThreadLiveUpdate || (event as? ServerMsg.ThreadMsg)?.push == true)) heardAt = now
        // Live state whose page couldn't be applied waits for the whole page: it speaks of entries that aren't here.
        if (!needsFullRefresh) settleLive(before)
        if (latest == null) reopenedAt = null
        return taken
    }
    private fun live(sessionId: String?, next: ThreadLive): Boolean {
        newest?.let { (session, held) -> if (session == sessionId && next.rev <= held.rev) return false }
        newest = sessionId to next
        return true
    }
    private fun settleLive(before: ThreadState) {
        val live = newest?.takeIf { (session, _) -> session == state.sessionId }?.second?.let { said ->
            // What the page already goes past isn't being written any more, though the office's word about that got lost.
            if (state.newerTrimmed || said.after == null || said.after == state.entries.lastOrNull()?.id) said else {
                val left = said.copy(phase = said.phase?.takeIf { (state.rows.lastOrNull { row -> row is ThreadRow.Turn } as ThreadRow.Turn?)?.current == true }?.let { ThreadLive.Phase(ThreadLive.PhaseKind.Working, "Working") }, prompt = null, pending = emptyList())
                state.live?.takeIf { it == left } ?: left
            }
        }
        // A turn's row stays when its prompt has left the page, and is known by it.
        val here = if (state.adopted.isEmpty() || state.entries === before.entries) emptySet() else state.entries.mapTo(HashSet()) { it.id }.apply { for (row in state.rows) if (row is ThreadRow.Turn) add(row.turnId) }
        val kept = when { before.sessionId != state.sessionId -> emptyMap(); state.entries === before.entries || state.adopted.keys.all { it in here } -> state.adopted; else -> state.adopted.filterKeys { it in here } }
        val landed = live?.landed.orEmpty().filter { (_, entry) -> entry !in kept }
        val shown = if (landed.isEmpty()) emptySet() else before.live?.run { pending.mapTo(HashSet()) { it.id }.apply { prompt?.let { add(it.id) } } }.orEmpty()
        val held = if (landed.isEmpty()) emptySet() else before.entries.mapTo(HashSet()) { it.id }
        val fresh = landed.filter { (pending, entry) -> pending in shown && entry !in held }.entries.associate { (pending, entry) -> entry to pending }
        if (live !== state.live || fresh.isNotEmpty() || kept.size != state.adopted.size) state = state.copy(live = live, adopted = if (fresh.isEmpty()) kept else kept + fresh)
    }
    private fun read(msg: ServerMsg.ThreadMsg, now: Long): Boolean {
        val isLatest = msg.before == null && latest?.request == msg.request
        val isPush = msg.push && msg.before == null && state.phase != ThreadPhase.Unavailable
        if (msg is ServerMsg.ThreadDelta) {
            if (!isLatest && !isPush) return false
            answered = true; latest = null
            if (msg.error != null) return applyReadError(msg.error, now)
            val base = lastPage
            val rebuilt = if (base != null && base.rev == msg.baseRev) ThreadDeltaCodec.applyPageDelta(base, msg) else null
            if (rebuilt == null) { lastPage = null; needsFullRefresh = true; return true }
            return applySnapshot(rebuilt)
        }
        val snap = msg as ServerMsg.ThreadSnapshot
        val isEarlier = earlier?.let { it.request == snap.request && it.before == snap.before } == true
        if (!isLatest && !isPush && !isEarlier) return false
        answered = true
        if (isEarlier) {
            val before = earlier?.before; earlier = null
            state = when {
                snap.error != null -> state.copy(loadingEarlier = false, earlierError = snap.error)
                snap.sessionId != state.sessionId || state.entries.firstOrNull()?.seq != before -> state.copy(loadingEarlier = false)
                else -> older(snap, before ?: Long.MAX_VALUE)
            }
            return true
        }
        latest = null
        if (snap.error != null) return applyReadError(snap.error, now)
        if (snap.unchanged) {
            val base = lastPage
            if (snap.sessionId != state.sessionId || base == null) { lastPage = null; needsFullRefresh = true; return true }
            lastPage = base.copy(rev = snap.rev ?: base.rev, hasMore = snap.hasMore)
            needsFullRefresh = false; state = state.copy(phase = ThreadPhase.Ready, error = null)
            return true
        }
        return applySnapshot(snap)
    }
    private fun armStartup(now: Long) { if (startupUntil == Long.MAX_VALUE) startupUntil = now + STARTUP_GRACE_MS }
    private fun holdNotReady(error: String, now: Long): Boolean = !loaded && error == SESSION_NOT_READY && (starting || (startupUntil != 0L && now < startupUntil))
    private fun releaseStartup(now: Long): Boolean {
        val held = heldNotReady ?: return false
        if (holdNotReady(held, now)) return false
        heldNotReady = null
        state = state.copy(phase = if (state.entries.isEmpty()) ThreadPhase.Error else ThreadPhase.Ready, error = held)
        return true
    }
    private fun applyReadError(error: String, now: Long): Boolean {
        if (holdNotReady(error, now)) {
            armStartup(now); heldNotReady = error
            state = state.copy(phase = if (state.entries.isEmpty()) ThreadPhase.Loading else ThreadPhase.Ready, error = null)
            return true
        }
        heldNotReady = null
        state = state.copy(phase = if (state.entries.isEmpty()) ThreadPhase.Error else ThreadPhase.Ready, error = error)
        return true
    }
    private fun applySnapshot(msg: ServerMsg.ThreadSnapshot): Boolean {
        needsFullRefresh = false; loaded = true; heldNotReady = null
        val page = msg.entries.sortedBy { it.seq }.distinctBy { it.id }
        val support = ThreadSupport.of(msg.presentation)
        val incoming = incoming(msg, support)
        val newSession = msg.sessionId != state.sessionId && (state.sessionId != null || state.entries.isNotEmpty())
        val base = if (newSession) emptyList() else state.entries
        val first = page.firstOrNull()
        val anchored = first != null && base.any { it.id == first.id && it.seq == first.seq }
        if (state.newerTrimmed && !newSession && page.isNotEmpty()) {
            val ids = mutableMapOf<Long, String?>()
            for (entry in page) ids[entry.seq] = if (entry.seq in ids) null else entry.id
            if (base.none { it.seq in ids && ids[it.seq] != it.id }) {
                val byId = page.associateBy { it.id }; val rowsById = incoming.associateBy { it.id }
                lastPage = if (msg.rev != null) msg else null
                state = state.copy(phase = ThreadPhase.Ready, entries = base.map { byId[it.id] ?: it }, rows = state.rows.map { held -> rowsById[held.id]?.let { if (held is ThreadRow.Turn && it is ThreadRow.Turn) it.copy(from = held.from, to = held.to) else it } ?: held }, support = support, error = null)
                return true
            }
        }
        val (entries, hasMore, reset) = when {
            page.isEmpty() -> Triple(emptyList(), msg.hasMore, true)
            !msg.hasMore -> Triple(page, false, true)
            base.isEmpty() -> Triple(page, true, newSession)
            anchored -> page.first().let { f -> Triple(base.filter { it.seq < f.seq } + page, f.seq <= base.first().seq || state.hasMore, false) }
            else -> Triple(page, true, true)
        }
        val kept = if (entries.size > MAX_ENTRIES) entries.takeLast(MAX_ENTRIES) else entries
        val held = if (reset || base.isEmpty()) emptyList() else state.rows
        val cut = minOf(incoming.firstOrNull()?.from ?: Long.MAX_VALUE, page.firstOrNull()?.seq ?: Long.MAX_VALUE)
        val rows = if (page.isEmpty()) emptyList() else joinRows(rowsBefore(held, cut, kept), incoming)
        if (reset || kept.size < entries.size) earlier = null
        lastPage = if (msg.rev != null) msg else null
        state = state.copy(
            phase = ThreadPhase.Ready, sessionId = msg.sessionId, entries = kept,
            rows = if (kept.size < entries.size) within(rows, kept) else rows, support = support,
            hasMore = hasMore || kept.size < entries.size, error = null,
            loadingEarlier = if (reset || kept.size < entries.size) false else state.loadingEarlier,
            earlierError = if (reset) null else state.earlierError, newerTrimmed = false,
        )
        return true
    }
    private fun older(msg: ServerMsg.ThreadSnapshot, before: Long): ThreadState {
        val loaded = state.entries.mapTo(HashSet()) { it.id }
        val page = msg.entries.filter { it.seq < before && it.id !in loaded }.sortedBy { it.seq }.distinctBy { it.id }
        val all = page + state.entries
        val kept = if (all.size > MAX_ENTRIES) all.take(MAX_ENTRIES) else all
        val support = ThreadSupport.of(msg.presentation)
        val heldFrom = state.rows.firstOrNull()?.from ?: Long.MAX_VALUE
        val rows = joinRows(rowsBefore(incoming(msg, support), heldFrom, kept), state.rows)
        return state.copy(
            entries = kept, rows = if (kept.size < all.size) within(rows, kept) else rows, support = support,
            hasMore = msg.hasMore, loadingEarlier = false, earlierError = null, newerTrimmed = state.newerTrimmed || kept.size < all.size,
        )
    }
    private fun incoming(msg: ServerMsg.ThreadSnapshot, support: ThreadSupport) = if (support == ThreadSupport.Supported) msg.presentation?.rows.orEmpty() else emptyList()
    private fun rowsBefore(held: List<ThreadRow>, cut: Long, entries: List<ThreadEntry>): List<ThreadRow> {
        val seq = entries.associate { it.id to it.seq }
        fun isHeld(id: String) = (seq[id] ?: Long.MAX_VALUE) <= cut - 1
        fun stateOf(actions: List<ThreadModelAction>): ActivityState {
            fun has(s: ActivityState) = actions.any { it.state == s && it.causedBy == null }
            return when { has(ActivityState.Failed) -> ActivityState.Failed; has(ActivityState.Incomplete) -> ActivityState.Incomplete; has(ActivityState.Cancelled) -> ActivityState.Cancelled; else -> ActivityState.Complete }
        }
        val rows = mutableListOf<ThreadRow>()
        for (row in held) {
            if (row.to < cut) { rows += row; continue }
            if (row !is ThreadRow.Activity || row.from >= cut) continue
            val sourceIds = row.sourceIds.filter(::isHeld)
            val blocks = row.blocks.mapNotNull { block -> when (block) {
                    is ThreadBlock.Thought -> block.takeIf { isHeld(block.id) }
                    is ThreadBlock.Tools -> block.actions.filter { isHeld(it.id) }.takeIf { it.isNotEmpty() }?.let { actions ->
                        if (actions.size == block.actions.size) block else block.copy(label = "Earlier tools", state = stateOf(actions), live = false, card = block.card, actions = actions)
                    }
                }
            }
            if (sourceIds.isEmpty() || blocks.isEmpty()) continue
            val actions = blocks.flatMap { if (it is ThreadBlock.Tools) it.actions else emptyList() }
            rows += row.copy(to = cut - 1, sourceIds = sourceIds, label = "Earlier activity", state = stateOf(actions), live = false, status = null, failed = row.failed.filter { isHeld(it.id) }, blocks = blocks, stepSegments = emptyList())
        }
        return rows
    }
    /** A turn has one row however many pages show it: the newest facts, where its prompt is. */
    private fun joinRows(older: List<ThreadRow>, newer: List<ThreadRow>): List<ThreadRow> {
        val turns = newer.filterIsInstance<ThreadRow.Turn>().associateByTo(HashMap()) { it.id }
        val joined = older.map { row -> if (row is ThreadRow.Turn) turns.remove(row.id)?.copy(from = row.from, to = row.to) ?: row else row }
        return joined + newer.filter { it !is ThreadRow.Turn || it.id in turns }
    }
    private fun within(rows: List<ThreadRow>, entries: List<ThreadEntry>): List<ThreadRow> {
        val kept = entries.mapTo(HashSet()) { it.id }
        fun held(row: ThreadRow) = if (row is ThreadRow.Activity) row.sourceIds.any { it in kept } else row !is ThreadRow.Turn && row.id in kept
        val turns = rows.mapNotNullTo(HashSet()) { row -> (row as? ThreadRow.Activity)?.takeIf(::held)?.turn?.id }
        return rows.filter { row -> if (row is ThreadRow.Turn) row.turnId in kept || row.turnId in turns else held(row) }
    }
    companion object {
        const val MAX_ENTRIES = 2_000
        const val RESEND_MS = 5_000L
        const val UNAVAILABLE_MS = 6_000L
        const val QUIET_MS = 15_000L
        const val CATCH_UP_MS = 1_000L
        const val STARTUP_GRACE_MS = 8_000L
        const val SESSION_NOT_READY = "The local conversation file is not available yet."
    }
}
class ThreadFeeds(private val limit: Int = LIMIT) {
    private val feeds = LinkedHashMap<String, ThreadFeed>()
    fun obtain(key: String, workerId: String): ThreadFeed {
        val feed = feeds.remove(key)?.takeIf { it.workerId == workerId } ?: ThreadFeed(workerId)
        feeds[key] = feed
        while (feeds.size > limit) feeds.remove(feeds.keys.first())
        return feed
    }
    companion object { const val LIMIT = 8 }
}
