package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.runtime.*
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.input.nestedscroll.*
import androidx.compose.ui.layout.*
import androidx.compose.ui.unit.*
import kotlin.math.roundToInt
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel

/** Why the rows are about to change, which decides how they do it: work arriving, the reader opening something, or a page being caught up with. */
internal enum class ThreadCue { Push, Toggle, Load }

/**
 * The one owner of everything that moves in the Thread: which rows are on the page, how tall each one
 * stands, how much of a reply shows and where the page is scrolled to. All of it advances together,
 * once per frame, before the frame is laid out. A row that grows keeps its height until the next step,
 * so while the page follows its end, the end never leaves its place.
 */
@Stable internal class ThreadStage(val list: LazyListState, private val density: Density, followingState: MutableState<Boolean>) {
    var rows by mutableStateOf<List<ThreadItem>>(emptyList(), referentialEqualityPolicy())
        private set
    /** The page the rows came from. Everything drawn around them reads this one, so all of it changes in one frame. */
    var state by mutableStateOf<ThreadState?>(null, referentialEqualityPolicy())
        private set
    var onShown: (ThreadState) -> Unit = {}
    var following by followingState
        private set
    /** Off, everything simply appears. */
    var motion = true
    var paths = false
    private val slots = HashMap<String, ThreadSlot>()
    private val texts = HashMap<String, ThreadText>()
    private val entering = HashMap<String, Double>()
    /** What the rows now fading in measure together. */
    private var arriving = 0
    /** What those of a single line do. */
    private var brief = 0
    private val curtains = ArrayList<ThreadCurtain>()
    /** How tall each row stood when it was last laid out, on screen or not, and what stands around the rows. */
    private val tall = HashMap<String, Int>()
    private val around = HashMap<Any, Int>()
    private var slack by mutableIntStateOf(0)
    /** Room at the bottom of the screen that the page leaves alone for a message that was just sent. */
    private var spare by mutableIntStateOf(0)
    private val kept = ThreadFollow(density.density)
    private var keepsFor = 0.0
    /** Whether every height was known when the rows began to close. */
    private var straight = false
    private val glide = ThreadFollow(density.density)
    private val room = ThreadFollow(density.density)
    /** The rows as they will be once everything has come to rest. */
    var latest = emptyList<ThreadItem>()
        private set
    private var next: Pair<List<ThreadItem>, ThreadState>? = null
    private var cue = ThreadCue.Push
    private var settling = true
    private var withheld = emptySet<String>()
    private var opened: String? = null
    private var openedFor = 0.0
    private var closing = false
    private var pin = true
    private var place: Pair<String, Int>? = null
    private var viewport = IntSize.Zero
    private var lastFrame = 0L
    private var pace = FIRST_MS
    private var scope: CoroutineScope? = null
    private val wakes = Channel<Unit>(Channel.CONFLATED)

    internal fun wake() { wakes.trySend(Unit) }
    fun cue(why: ThreadCue) { if (why > cue) cue = why }
    fun submit(items: List<ThreadItem>, state: ThreadState) { next = items to state; wake() }
    /** Puts the first rows on the page before it is drawn at all. */
    fun open(items: List<ThreadItem>, from: ThreadState) {
        state = from
        onShown(from)
        if (items.isEmpty()) return
        apply(items, ThreadCue.Load)
        if (following) list.requestScrollToItem(items.size + FURNITURE - 1)
    }
    /** The first row on screen and how far it is scrolled, for a reader who isn't at the end. */
    fun spot(): Pair<String, Int>? {
        if (following || rows.isEmpty()) return null
        val index = list.firstVisibleItemIndex
        return if (index == 0) HEAD to list.firstVisibleItemScrollOffset else rows.getOrNull(index - 1)?.let { it.key to list.firstVisibleItemScrollOffset }
    }
    /** Puts the message [id] at the top of the page, unless its beginning is on screen already. */
    fun show(id: String) {
        val at = rows.indexOfFirst { (it as? ThreadItem.Message)?.id == id || (it as? ThreadItem.Notice)?.row?.id == id }
        if (at < 0) return
        detach(); room.stop(); opened = null
        val seen = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == rows[at].key }
        if (seen == null || seen.offset < 0 || (seen.offset > viewport.height / 2 && seen.offset + seen.size > list.layoutInfo.viewportEndOffset)) list.requestScrollToItem(at + 1)
    }    
    fun slot(key: String): ThreadSlot = slots.getOrPut(key) { ThreadSlot(key, this, density.density) }
    fun text(key: String): ThreadText? = texts[key]
    /** The rows on screen, by key. */
    fun visibleKeys(): Set<String> = Snapshot.withoutReadObservation { list.layoutInfo.visibleItemsInfo.filter { it.size > 0 }.mapNotNullTo(HashSet()) { it.key as? String } }

    fun toggled(row: String, open: Boolean) {
        cue(ThreadCue.Toggle)
        detach()
        room.stop()
        if (open) { opened = row; openedFor = 0.0; closing = false } else { opened = null; closing = true }
        wake()
    }
    fun detach() { following = false; glide.stop() }
    /** Puts the reader back where [key] was [offset] px above the top, once there are rows. */
    fun restore(key: String, offset: Int) { place = key to offset; following = false }
    fun forget() { latest = emptyList(); next = null; place = null; following = true; cue(ThreadCue.Load) }
    /**
     * A message left the box, which gets smaller, and it comes to the page a moment later. The room this gives is
     * kept for it, so the page doesn't come down and go up again in between.
     */
    fun sent() {
        if (!following || !motion || !list.canScrollBackward) return
        keepsFor = KEEP_MS
        wake()
    }
    /** Back to the end: glides when it is near, and from half a page away when it is not. */
    fun jump() {
        opened = null; room.stop(); following = true
        val near = fromEnd()
        when {
            !motion -> pin = true
            near != null && near <= viewport.height -> rejoin(near)
            else -> scope?.launch(start = CoroutineStart.UNDISPATCHED) {
                list.scrollToItem((list.layoutInfo.totalItemsCount - 1).coerceAtLeast(0))
                list.dispatchRawDelta(-most())
                fromEnd()?.let(::rejoin)
                wake()
            }
        }
        wake()
    }
    /** Pixels between the end of the page and the bottom of the screen; null while the end isn't laid out. */
    fun fromEnd(): Float? {
        val info = list.layoutInfo
        val last = info.visibleItemsInfo.lastOrNull()?.takeIf { it.index == info.totalItemsCount - 1 } ?: return null
        return (last.offset + last.size - info.viewportEndOffset).toFloat().coerceAtLeast(0f)
    }

    val scrolling = object : NestedScrollConnection {
        override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
            opened = null
            if (available.y > 0f && list.canScrollBackward) detach()
            return Offset.Zero
        }
    }
    /** The last thing on the page, with the room it needs under it. */
    val under = Modifier.layout { measurable, constraints -> val end = measurable.measure(constraints); layout(end.width, end.height + slack) { end.place(0, 0) } }
    /** Keeps the end in place through a change of the page's own size, in the very layout that applies it. */
    val port = Modifier.layout { measurable, constraints ->
        val size = IntSize(constraints.maxWidth, constraints.maxHeight)
        if (size != viewport) Snapshot.withoutReadObservation {
            val last = list.layoutInfo.totalItemsCount - 1
            if (size.width != viewport.width) { tall.clear(); around.clear(); kept.stop() }
            val more = size.height - viewport.height
            if (more < 0) keep(more) else if (following && keepsFor > 0) keep((more - glide.gap.roundToInt()).coerceAtLeast(0))
            if (viewport != IntSize.Zero && following && last >= 0 && !list.isScrollInProgress) list.requestScrollToItem(last)
            viewport = size
        }
        val height = size.height - spare
        val page = measurable.measure(constraints.copy(minHeight = height, maxHeight = height))
        layout(page.width, size.height) { page.place(0, 0) }
    }

    suspend fun run() = coroutineScope {
        scope = this
        launch {
            snapshotFlow { list.isScrollInProgress }.collect { busy ->
                if (busy) return@collect
                val gap = fromEnd()
                // Scrolled back by something other than a finger, such as a screen reader.
                if (following && list.lastScrolledBackward && (gap == null || gap / density.density > ThreadScroll.REJOIN)) detach()
                if (gap == null) pin = following else if (following || (opened == null && ThreadScroll.rejoins(gap / density.density, list.lastScrolledBackward))) rejoin(gap)
                wake()
            }
        }
        // Whatever else changed the page's height, the end is where the reader left it: on screen.
        launch {
            snapshotFlow { list.layoutInfo }.collect {
                if (!following || !glide.resting || list.isScrollInProgress || rows.isEmpty()) return@collect
                val gap = fromEnd()
                if (gap != null && gap < 1f) return@collect
                if (gap == null || slots.values.any { it.moving }) pin = true else rejoin(gap)
                wake()
            }
        }
        while (true) {
            wakes.receive()
            while (withFrameNanos { now ->
                // A frame that was held up isn't made up for in one step, which would be a jump: time picks up again over the next few.
                val ms = minOf((now - lastFrame) / 1_000_000.0, pace * QUICKER)
                lastFrame = now
                pace = maxOf(ms, FIRST_MS)
                frame(ms)
            }) Unit
            pace = FIRST_MS
        }
    }
    private fun keep(more: Int) { kept.grew(maxOf(more.toFloat(), -kept.gap)); spare = kept.gap.roundToInt() }
    private fun rejoin(gap: Float) { following = true; glide.grew(gap - glide.gap) }

    /** One step of everything; false once nothing is left to move. */
    private fun frame(ms: Double): Boolean {
        settling = false
        for (item in list.layoutInfo.visibleItemsInfo) if (item.index == 0 || item.index > rows.size) around[item.key] = item.size - if (item.index == rows.size + FURNITURE - 1) slack else 0
        val given = next
        next = null
        val why = cue
        if (given != null) { cue = ThreadCue.Push; state = given.second; onShown(given.second) }
        var moved = given != null && apply(given.first, why)
        var busy = false
        val full = list.canScrollBackward || list.canScrollForward
        val waits = !full && texts.values.any { it.held }
        val fades = entering.entries.iterator()
        while (fades.hasNext()) {
            val fade = fades.next()
            // The words of a reply come in by themselves.
            val written = fade.key in texts
            // Fading in where there is no room yet would show half a line.
            if (written || slots[fade.key]?.fits(with(density) { FADES_AT.toPx() }) != false) fade.setValue(fade.value + ms)
            val done = fade.value >= ThreadChange.ENTER_MS || !motion
            slots[fade.key]?.fade(if (done || written) 1f else (fade.value / ThreadChange.ENTER_MS).toFloat().let { 1 - (1 - it) * (1 - it) })
            if (done) { fades.remove(); drop(fade.key) } else busy = true
        }
        if (entering.isEmpty()) { arriving = 0; brief = 0 }
        var share = 1.0
        if (curtains.isNotEmpty()) {
            for (curtain in curtains) { val left = curtain.step(if (motion) ms else curtain.ms); if (!curtain.opening) share = minOf(share, left); for (key in curtain.keys) slots[key]?.redraw() }
            val done = curtains.filter { it.done }
            if (done.isNotEmpty()) {
                curtains -= done.toSet()
                for (curtain in done) for (key in curtain.keys) if (curtain.opening) { slots[key]?.curtain = null; drop(key) } else slots.remove(key)
                withheld = emptySet()
                lay(latest)
            }
            moved = true; busy = true
        }
        fun stands() = if (kept.resting) 0 else slots.values.sumOf { it.standing(it.natural) }
        val stood = stands()
        for (slot in slots.values) if (slot.step(ms, motion, share, text = texts[slot.key], awaited = waits && slot.rising && texts[slot.key]?.held != true)) { moved = true; busy = true }
        // A reply doesn't begin before the step above it can be read. On a page that isn't full, that step would push its first words down until it has all its height.
        val opening = rows.indexOfFirst { row -> slots[row.key]?.let { it.hidden || (!full && (it.opening || it.rising)) || (it.natural < 0 && row.key in entering) } == true }
        for ((key, text) in texts) {
            if (text.held) text.held = opening >= 0 && rows.indexOfFirst { it.key == key } > opening
            if (text.step(ms, motion) || text.held) busy = true
        }
        slack = roomUnder()
        if (!kept.resting) { keep(minOf(stood - stands(), 0)); moved = true }
        if (!following) keepsFor = 0.0
        if (keepsFor > 0) { keepsFor -= ms; busy = true } else if (!kept.resting) { if (motion) kept.step(ms) else kept.stop(); spare = kept.gap.roundToInt(); busy = true }
        if (scroll(ms, moved)) busy = true
        if (!busy && closing) { closing = false; if (!following && (fromEnd() ?: Float.MAX_VALUE) / density.density <= ThreadScroll.AT_END) following = true }
        return busy
    }

    /**
     * A page that folds to less than a screen lifts its end while its beginning comes down. Kept at the bottom until
     * then, the rows between would go down first and up after; with this room under it each goes one way.
     */
    private fun roomUnder(): Int {
        val closing = curtains.filter { !it.opening }
        val height = closing.sumOf { it.height }
        if (!following || !straight || height == 0) return 0
        val rest = list.layoutInfo.beforeContentPadding + around.values.sum() + latest.sumOf { tall[it.key] ?: 0 }
        val left = closing.sumOf { curtain -> curtain.keys.sumOf(curtain::shown) }
        return ((viewport.height - rest) * (1 - left.toFloat() / height)).roundToInt().coerceAtLeast(0)
    }

    private fun scroll(ms: Double, moved: Boolean): Boolean {
        val last = rows.size + FURNITURE - 1
        if (list.isScrollInProgress) { glide.stop(); room.stop(); return false }
        if (!following) return makeRoom(ms)
        if (glide.resting) { if (moved || pin) list.requestScrollToItem(last); pin = false; return false }
        val gap = fromEnd()
        if (gap == null || !motion) { glide.stop(); list.requestScrollToItem(last); return true }
        glide.grew(maxOf(gap, 0f) - glide.gap)
        list.dispatchRawDelta(gap - glide.step(ms))
        if (glide.resting) { pin = true }
        return true
    }
    /** Brings what the reader just opened into view, without pushing its own line off the top. */
    private fun makeRoom(ms: Double): Boolean {
        val key = opened ?: return false
        openedFor += ms
        val info = list.layoutInfo
        val row = info.visibleItemsInfo.firstOrNull { it.key == key }
        if (row == null || openedFor > ROOM_MS) { opened = null; room.stop(); return false }
        val slot = slots[key]
        val fold = rows.indexOfFirst { it.key == key }.let { at -> rows.getOrNull(at + 1)?.key }?.let { below -> curtains.firstOrNull { it.opening && it.keys.first() == below } }
        val margin = with(density) { ROOM_MARGIN.toPx() }
        val by = ThreadScroll.reveal(row.offset - margin, row.offset + (slot?.natural ?: row.size) + (fold?.height ?: 0) + margin, info.viewportEndOffset.toFloat())
        room.grew(by - room.gap)
        if (!room.resting) list.dispatchRawDelta(by - if (motion) room.step(ms) else 0f)
        return true
    }

    private fun apply(items: List<ThreadItem>, why: ThreadCue): Boolean {
        if (items === latest) return false
        val shown = rows
        val fresh = latest.isEmpty() || why == ThreadCue.Load || !motion
        latest = items
        val keys = items.mapTo(HashSet()) { it.key }
        texts.keys.retainAll(keys)
        tall.keys.retainAll { it in keys || slots[it]?.curtain != null }
        for (item in items) if (item is ThreadItem.Message && item.role == ThreadRole.Assistant && (item.growing || item.key in texts)) texts.getOrPut(item.key) { ThreadText(paths) }.set(item.text, item.growing, atOnce = fresh)
        if (fresh) {
            settling = true
            withheld = emptySet(); curtains.clear(); entering.clear()
            kept.stop(); spare = 0
            slots.values.forEach { it.rest() }
            lay(items)
            place?.let { (key, offset) ->
                val at = if (key == HEAD) 0 else items.indexOfFirst { it.key == key } + 1
                if (at > 0 || key == HEAD) list.requestScrollToItem(at, offset) else following = true
            }
            place = null
            pin = true
            return true
        }
        val before = shown.mapTo(HashSet()) { it.key }
        val visible = visibleKeys()
        for (key in before) slots[key]?.takeIf { it.curtain?.opening == false && key in keys }?.let { slot ->
            val curtain = slot.curtain ?: return@let
            if (why == ThreadCue.Toggle && keys.containsAll(curtain.keys)) curtain.turn(open = true) else slot.release()
        }
        val gone = before.filterTo(HashSet()) { it !in keys && it in visible }
        for (curtain in curtains) if (curtain.opening && curtain.keys.none { it in keys }) curtain.turn(open = false)
        val merged = ThreadChange.merge(shown, items, gone)
        val folding = gone.filterTo(HashSet()) { slots[it]?.curtain == null }
        if (folding.isNotEmpty()) straight = (straight || curtains.none { !it.opening }) && around.size == FURNITURE && items.all { it.key in tall }
        val far = folding.sumOf { key -> slot(key).let { it.standing(it.natural).coerceAtMost(viewport.height) } } / density.density
        for (run in ThreadChange.runs(merged, folding)) fold(run, open = false, ms = ThreadCurtain.lasting(far))
        val added = items.filter { it.key !in before && it.key !in withheld }.mapTo(HashSet()) { it.key }
        if (why == ThreadCue.Toggle) {
            val most = list.layoutInfo.viewportSize.height / with(density) { ROW_LEAST.roundToPx() } + 1
            val runs = ThreadChange.runs(merged, added)
            withheld = withheld + runs.flatMap { it.drop(most) }
            for (run in runs) fold(run.take(most), open = true)
        } else for (key in added) { entering[key] = 0.0; slot(key).fade(if (texts[key] != null) 1f else 0f) }
        lay(items)
        return true
    }
    private fun fold(keys: List<String>, open: Boolean, ms: Double = ThreadCurtain.FOLD_MS) {
        val curtain = ThreadCurtain(keys, open, ms)
        for (key in keys) slot(key).let { curtain.measured(key, it.standing(it.natural)); it.curtain = curtain }
        curtains += curtain
    }
    /** Puts [items] on the page, with the rows that are still closing, and holds the first row a reader has on screen. */
    private fun lay(items: List<ThreadItem>) {
        val leaving = curtains.filter { !it.opening }.flatMapTo(HashSet()) { it.keys }
        val out = ThreadChange.merge(rows, if (withheld.isEmpty()) items else items.filter { it.key !in withheld }, leaving)
        if (!following && rows.isNotEmpty()) {
            val held = list.layoutInfo.visibleItemsInfo.filter { it.offset + it.size > 0 }
            val at = out.withIndex().associate { (i, item) -> item.key to i + 1 }
            // The list keeps its first row in place by itself, unless that is the heading or a row that went.
            val anchor = held.firstOrNull { it.key in at }
            val first = held.firstOrNull()
            if (anchor != null && first != null && anchor !== first && (first.index > 0 || at[anchor.key] != anchor.index)) list.requestScrollToItem(at.getValue(anchor.key as String), -anchor.offset)
        }
        rows = out
    }

    internal fun stood(key: String, height: Int) { tall[key] = height }
    internal fun entering(key: String) = key in entering && !settling
    /** Rows that fill much of the screen push off it what is there to read, so they don't fade in: the page would be empty meanwhile. */
    internal fun arrived(height: Int, short: Boolean) {
        arriving += height
        if (short) brief += height
        if (arriving <= viewport.height * MUCH) return
        for (fade in entering.entries) { fade.setValue(ThreadChange.ENTER_MS); slots[fade.key]?.fade(1f, atOnce = brief > viewport.height * MUCH) }
    }
    internal fun settling() = settling
    internal fun most(): Float = viewport.height * FAR
    internal fun screen() = viewport.height
    internal fun left(slot: ThreadSlot) { if (slot.curtain == null && slot.key !in entering && slots[slot.key] === slot) slots.remove(slot.key) }
    private fun drop(key: String) { if (slots[key]?.natural == -1) slots.remove(key) }

    companion object {
        /** Items of the page that aren't rows of the transcript, see [Thread]. */
        const val FURNITURE = 5
        const val HEAD = "thread.head"
        private const val FIRST_MS = 8.0
        private const val QUICKER = 1.25
        private const val ROOM_MS = 400.0
        private const val KEEP_MS = 1_500.0
        private const val FAR = 0.6f
        private const val MUCH = 0.4f
        private val ROOM_MARGIN = 24.dp
        private val FADES_AT = 48.dp
        private val ROW_LEAST = 28.dp
    }
}

/** How much of one row shows. The row is laid out at its own height; the page gives it this much of it. */
@Stable internal class ThreadSlot(val key: String, private val stage: ThreadStage, density: Float) {
    var natural = -1
        private set
    private var width = -1
    /** Whether the row is still making its first room on the page. */
    internal var opening = false
        private set
    /** Whether it has no room yet for its one line. */
    internal val hidden get() = opening && curtain == null && near(standing(natural) + over, natural) == 0f
    private var rises = false
    /** Whether it still pushes down what stands under it on a page that isn't full. */
    internal val rising get() = rises && standing(natural) < natural
    private val follow = ThreadFollow(density)
    val room = ThreadRoom()
    /** Every row keeps this much free above its first words, so while a row grows its last line can already stand in it. */
    private val over = (OVER * density).roundToInt()
    private val lineMost = LINE_MOST * density
    private val first = FIRST_LINE * density
    private val rest = maxOf(1.5f, density / 2)
    internal var curtain: ThreadCurtain? = null
    private var alpha by mutableFloatStateOf(1f)
    private var tick by mutableIntStateOf(0)

    val modifier = Modifier.layout { measurable, constraints ->
        tick
        val row = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
        val height = measured(row.height, constraints.maxWidth)
        layout(row.width, height) {
            row.placeWithLayer(0, 0) {
                val room = when { curtain != null -> near(height, standing(row.height)); opening -> near(height + over, row.height); else -> 1f }
                if (room == 1f) opening = false
                alpha = minOf(this@ThreadSlot.alpha, room)
                clip = true
                shape = Cut(if (curtain == null && follow.gap > 0) minOf(row.height, height + over) else height)
            }
        }
    }.onPlaced { room.at = it }
    private fun measured(height: Int, width: Int): Int {
        val before = natural
        natural = height
        stage.stood(key, height)
        val resized = width != this.width
        this.width = width
        curtain?.let { it.measured(key, standing(height)); return it.shown(key).also { shown -> room.height = if (shown < height) shown else ThreadRoom.ALL } }
        when {
            before < 0 -> if (stage.entering(key)) { opening = true; rises = true; follow.grew(height.toFloat()); stage.arrived(height, short = height <= lineMost) }
            resized || stage.settling() -> follow.stop()
            // What became much shorter is let go of at once: a list closes such a hole by itself, and until then it would be an empty page.
            before != height -> { follow.grew(maxOf((height - before).toFloat(), -stage.most() - follow.gap)); if (stage.entering(key)) stage.arrived(height - before, short = false) }
        }
        if (!follow.resting) stage.wake()
        makeRoom()
        return standing(height)
    }
    /** No edge cuts through words: a row of one line shows only while it stands clear of them. */
    private fun near(shown: Int, height: Int): Float = if (height > lineMost) 1f else ((shown.toFloat() / height.coerceAtLeast(1) - WORDS_END) / (1 - WORDS_END)).coerceIn(0f, 1f)
    private fun makeRoom() { room.height = if (follow.gap > 0) standing(natural) + over else ThreadRoom.ALL }
    /** Whether enough of the row stands for a line in it, or [least] px of a tall one. */
    internal fun fits(least: Float) = natural < 0 || curtain != null || standing(natural) + over >= minOf(least, natural * ENOUGH)
    /** How much of [height] shows by now. A curtain opens and closes over that much, so what still grows waits for it. */
    internal fun standing(height: Int): Int = (height - follow.gap).roundToInt().coerceAtLeast(0)
    /** While other rows close no more than [share] of what is missing is left, so all of it has ended when they have. */
    internal fun step(ms: Double, motion: Boolean, share: Double, text: ThreadText?, awaited: Boolean): Boolean {
        if (follow.resting || curtain != null) return false
        // Nobody can follow so much with their eyes. Less than a screenful is never cut: what is there to read would jump by it.
        // It is let go here and not where it was measured, so the page is there to follow it.
        if (follow.gap > stage.most() + stage.screen()) follow.grew(stage.most() - follow.gap)
        when {
            !motion -> follow.stop()
            awaited -> follow.step(ms, share, ThreadFollow.STIFF_AWAITED)
            text == null -> follow.step(ms, share)
            // It has nothing to show yet, so it takes no room ahead of its words.
            text.held -> Unit
            text.growing -> follow.flow(ms, first - (natural - follow.gap))
            else -> follow.step(ms, share, ThreadFollow.STIFF_LAST)
        }
        // Nobody sees the last pixel close.
        if (awaited && follow.gap < rest) follow.stop()
        if (follow.resting) { opening = false; rises = false }
        makeRoom()
        tick++
        return true
    }
    internal val moving get() = !follow.resting
    internal fun redraw() { tick++ }
    /** [atOnce]: without waiting until there is room for its words. */
    internal fun fade(to: Float, atOnce: Boolean = false) { alpha = to; if (atOnce) { opening = false; rises = false } }
    internal fun rest() { follow.stop(); curtain = null; opening = false; rises = false; alpha = 1f; natural = -1; room.height = ThreadRoom.ALL; tick++ }
    /** Lets go of a curtain that was closing, at the height it had reached. */
    internal fun release() {
        val shown = curtain?.shown(key) ?: return
        curtain = null
        follow.stop(); follow.grew((natural - shown).toFloat())
        makeRoom()
        tick++
    }
    suspend fun settled() { do withFrameNanos { } while (!follow.resting) }
    private companion object { const val ENOUGH = 0.7f; const val OVER = 12; const val LINE_MOST = 64; const val FIRST_LINE = 34; const val WORDS_END = 0.75f }
}
private class Swap(var state: Any) { var from = 0; var shown = 0; var under: Any = state }
/**
 * Lets what stands here change to something of another height, for another [state], without its neighbour jumping.
 * [fromEnd] keeps its end in place and closes or opens the room above it.
 */
@Composable internal fun Modifier.swapping(state: Any, motion: Boolean, fromEnd: Boolean = false): Modifier {
    val swap = remember { Swap(state) }
    val share = remember { Animatable(1f) }
    LaunchedEffect(state) {
        if (swap.under == state) return@LaunchedEffect
        share.snapTo(0f)
        swap.under = state
        share.animateTo(1f, tween(if (motion) ThreadCurtain.FOLD_MS.toInt() else 0))
    }
    return clipToBounds().layout { measurable, constraints ->
        val body = measurable.measure(constraints)
        val done = share.value
        if (swap.state != state) { swap.from = swap.shown - body.height; swap.state = state }
        // The new state can be laid out before its motion has begun, or after.
        swap.shown = (body.height + swap.from * (if (swap.under == state) 1f - done else 1f)).roundToInt().coerceIn(0, constraints.maxHeight)
        layout(body.width, swap.shown) { body.place(0, if (fromEnd) swap.shown - body.height else 0) }
    }
}
private data class Cut(val height: Int) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density) = Outline.Rectangle(Rect(-size.width, 0f, size.width * 2, height.toFloat()))
}

/**
 * A reply from its first word until long after it was saved. It is laid out as far as it is known, so the page
 * makes room for a line before its words come, and drawn as far as it shows.
 */
@Stable internal class ThreadText(paths: Boolean) {
    private val stream = MarkdownStream(paths = paths, math = true)
    private val reveal = ThreadReveal()
    private var source: String? = null
    var growing by mutableStateOf(true)
        private set
    var blocks by mutableStateOf<List<Markdown.Block>>(emptyList(), referentialEqualityPolicy())
        private set
    private var reach by mutableStateOf(reveal.reach)
    /** Until it has begun it can be made to wait. Only its first words are ready then; the rest comes at its own pace. */
    var held by mutableStateOf(true)
    /** Whether any of it shows. */
    val begun: Boolean get() = !held && !reach.none
    /** How many characters of a block show. */
    fun shown(block: Int): Int = if (held) 0 else reach.of(block)
    fun set(text: String, growing: Boolean, atOnce: Boolean) {
        if (text != source || this.growing != growing) {
            source = text
            val landed = this.growing && !growing
            this.growing = growing
            val read = stream.parse(text, complete = !growing)
            // The saved text is read from the start again; what it has in common with the page stays the block it was.
            blocks = if (landed) read.mapIndexed { i, block -> blocks.getOrNull(i)?.takeIf { it == block } ?: block } else read
            reveal.set(blocks, complete = !growing, within = if (landed) ThreadReveal.DRAIN_MS else ThreadReveal.CATCH_UP_MS)
        }
        if (atOnce) { reveal.skip(); held = false }
        reach = reveal.reach
    }
    fun step(ms: Double, motion: Boolean): Boolean {
        if (reveal.settled) return false
        if (!motion) reveal.skip() else reveal.advance(ms, if (held) FIRST_WORDS else Int.MAX_VALUE)
        reach = reveal.reach
        return !reveal.settled
    }
    private companion object { const val FIRST_WORDS = 24 }
}

internal val LocalThreadSlot = staticCompositionLocalOf<ThreadSlot?> { null }
/** A row of the page: it stands as tall as the stage says, and what it holds never has to know. */
@Composable internal fun ThreadPlace(stage: ThreadStage, key: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val slot = remember(stage, key) { stage.slot(key) }
    DisposableEffect(slot) { onDispose { stage.left(slot) } }
    CompositionLocalProvider(LocalThreadSlot provides slot, LocalThreadRoom provides slot.room) { Box(modifier.fillMaxWidth().then(slot.modifier)) { content() } }
}
/** The last part of a row, which opens and closes. It stays in place until the row has closed over it, and for good if [stays]. */
@Composable internal fun Disclosed(open: Boolean, stays: Boolean = false, content: @Composable () -> Unit) {
    val slot = LocalThreadSlot.current
    var kept by remember { mutableStateOf(open) }
    LaunchedEffect(open) { if (!open) slot?.settled(); kept = open }
    if (open || kept || stays) Box(Modifier.fillMaxWidth().layout { measurable, constraints -> val body = measurable.measure(constraints); layout(body.width, if (open) body.height else 0) { body.place(0, 0) } }) { content() }
}
