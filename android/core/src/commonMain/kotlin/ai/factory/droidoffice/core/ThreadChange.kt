package ai.factory.droidoffice.core

/**
 * Neighbouring rows that open or close as one: a single edge travels over all of them, and each row
 * shows the part of it that is above the edge. It can turn back halfway without a jump.
 */
class ThreadCurtain(val keys: List<String>, var opening: Boolean, val ms: Double = FOLD_MS) {
    private val heights = IntArray(keys.size)
    private val places = keys.withIndex().associate { (i, key) -> key to i }
    private var from = if (opening) 0.0 else 1.0
    private var elapsed = 0.0
    private val left: Double get() = (elapsed / ms).coerceIn(0.0, 1.0).let { t -> 1 - t * t * (3 - 2 * t) }
    private val share: Double get() = (if (opening) 1.0 else 0.0).let { to -> to + (from - to) * left }
    val done: Boolean get() = elapsed >= ms
    val height: Int get() = heights.sum()
    fun measured(key: String, height: Int) { heights[places.getValue(key)] = height }
    /** Moves on by [by] ms and tells how much of the way that was left is left now. */
    fun step(by: Double): Double { val before = left; elapsed += by; return if (before > 0) left / before else 0.0 }
    fun turn(open: Boolean) { if (open != opening) { from = share; opening = open; elapsed = 0.0 } }
    fun shown(key: String): Int {
        val at = places.getValue(key)
        var above = 0
        for (i in 0 until at) above += heights[i]
        return (height * share - above).toInt().coerceIn(0, heights[at])
    }
    companion object {
        const val FOLD_MS = 240.0
        private const val LONGEST_MS = 480.0
        /** A fold that has [far] dp to go takes a millisecond for each, within reason, so a tall one doesn't rush past. */
        fun lasting(far: Float): Double = far.toDouble().coerceIn(FOLD_MS, LONGEST_MS)
    }
}
object ThreadChange {
    const val ENTER_MS = 160.0
    /** [next] with the rows of [shown] that are [leaving] still in it, each after the row it followed. */
    fun merge(shown: List<ThreadItem>, next: List<ThreadItem>, leaving: Set<String>): List<ThreadItem> {
        if (leaving.isEmpty()) return next
        val present = next.mapTo(HashSet()) { it.key }
        val after = HashMap<String?, MutableList<ThreadItem>>()
        var last: String? = null
        for (item in shown) if (item.key in present) last = item.key else if (item.key in leaving) after.getOrPut(last) { ArrayList() } += item
        return buildList {
            after[null]?.let(::addAll)
            for (item in next) { add(item); after[item.key]?.let(::addAll) }
        }
    }
    /** The [keys] among [items], split wherever another row stands between them. */
    fun runs(items: List<ThreadItem>, keys: Set<String>): List<List<String>> {
        val out = ArrayList<List<String>>()
        var run = ArrayList<String>()
        for (item in items) if (item.key in keys) run += item.key else if (run.isNotEmpty()) { out += run; run = ArrayList() }
        if (run.isNotEmpty()) out += run
        return out
    }
}
