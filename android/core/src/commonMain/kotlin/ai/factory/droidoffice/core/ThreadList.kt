package ai.factory.droidoffice.core

/**
 * The transcript's list rows. A settled stretch is one row. A live stretch's steps are their own
 * rows, so a turn of hundreds of reads composes only the ones on screen. The first row of a stretch
 * keeps the activity's id, and a key from a step that has since folded resolves back to that id.
 */
object ThreadList {
    sealed interface Item {
        val key: String
        val row: Int
    }

    /** A message, a notice, a settled stretch, or a live stretch the office didn't segment. */
    data class Whole(override val key: String, override val row: Int) : Item

    /** The running turn's line ("Working for 12s"), when this stretch carries it. */
    data class TurnHead(override val key: String, override val row: Int) : Item

    /** One segment. [headerOnly] when its steps are the following [Child] rows. */
    data class Segment(override val key: String, override val row: Int, val segmentId: String, val headerOnly: Boolean) : Item

    /** One step of an open group: a read, a thought, a command. */
    data class Child(override val key: String, override val row: Int, val segmentId: String, val childId: String) : Item

    fun items(rows: List<ThreadRow>, asking: Boolean, groupToolSteps: Boolean, open: Map<String, Boolean> = emptyMap(), pending: Set<String> = emptySet()): List<Item> {
        val out = ArrayList<Item>(rows.size)
        for ((index, row) in rows.withIndex()) {
            val activity = row as? ThreadRow.Activity
            val segments = activity?.let { shown(it, groupToolSteps) }.orEmpty()
            if (activity == null || !activity.live || segments.isEmpty()) {
                out.add(Whole(row.id, index))
                continue
            }
            var first = true
            fun key(part: String) = if (first) {
                first = false
                activity.id
            } else {
                "${activity.id}/$part"
            }
            if (ThreadTurnLine.heads(activity, asking)) out.add(TurnHead(key("turn"), index))
            for (segment in segments) {
                val kids = children(activity, segment)
                val split = kids.isNotEmpty() && opened(segment, asking, open, pending)
                out.add(Segment(key(segment.id), index, segment.id, headerOnly = split))
                if (split) for (child in kids) out.add(Child(key(child), index, segment.id, child))
            }
        }
        return out
    }

    /**
     * How many row composables the stretch draws. Before a live stretch was its own list rows, one
     * list item composed all of these.
     */
    fun eagerRows(activity: ThreadRow.Activity, asking: Boolean, groupToolSteps: Boolean, open: Map<String, Boolean> = emptyMap(), pending: Set<String> = emptySet()): Int {
        val segments = shown(activity, groupToolSteps)
        if (segments.isEmpty()) return 1
        var count = if (ThreadTurnLine.heads(activity, asking)) 1 else 0
        for (segment in segments) {
            count += 1
            if (opened(segment, asking, open, pending)) count += children(activity, segment).size
        }
        return count
    }

    /** List rows a window of [viewport] slots composes out of [total]. */
    fun composedInWindow(total: Int, viewport: Int): Int = minOf(total, viewport.coerceAtLeast(0))

    /** While the transcript follows the bottom, it stays on the last row. */
    fun followIndex(items: List<Item>): Int = items.lastIndex

    fun indexOfRow(items: List<Item>, row: Int): Int = items.indexOfFirst { it.row == row }

    /** [key] itself, or the activity it belonged to once that stretch folded back into one row. */
    fun indexOfKey(items: List<Item>, key: String?): Int {
        if (key == null) return -1
        val exact = items.indexOfFirst { it.key == key }
        if (exact >= 0) return exact
        val head = key.substringBefore('/')
        return items.indexOfFirst { it.key == head }
    }

    private fun shown(activity: ThreadRow.Activity, groupToolSteps: Boolean): List<ThreadSegment> =
        if (groupToolSteps && activity.stepSegments.isNotEmpty()) activity.stepSegments else activity.segments

    private fun opened(segment: ThreadSegment, asking: Boolean, open: Map<String, Boolean>, pending: Set<String>): Boolean {
        val chosen = open[segment.id]
        return when (segment) {
            is ThreadSegment.Explore -> chosen ?: segment.open
            is ThreadSegment.Repeat -> chosen ?: segment.open
            is ThreadSegment.Tasks -> chosen ?: segment.open
            is ThreadSegment.Step -> chosen ?: ((segment.open || segment.actionIds.any { it in pending }) && !asking)
            is ThreadSegment.Thought, is ThreadSegment.Tool -> false
        }
    }

    private fun children(activity: ThreadRow.Activity, segment: ThreadSegment): List<String> {
        val blocks = activity.blocks.associateBy { it.id }
        return when (segment) {
            is ThreadSegment.Explore -> {
                val ids = segment.actionIds.toSet()
                buildList {
                    for (blockId in segment.blockIds) {
                        when (val block = blocks[blockId]) {
                            is ThreadBlock.Thought -> add(block.id)
                            is ThreadBlock.Tools -> for (action in block.actions) if (ids.isEmpty() || action.id in ids) add(action.id)
                            null -> Unit
                        }
                    }
                }
            }
            is ThreadSegment.Repeat -> segment.actionIds
            is ThreadSegment.Tasks -> segment.actionIds
            is ThreadSegment.Step -> segment.actionIds
            is ThreadSegment.Thought, is ThreadSegment.Tool -> emptyList()
        }
    }
}
