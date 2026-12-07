package ai.factory.droidoffice.core

/**
 * The line over a turn's work and what the Thread reads from it, as src/client/ui/worker-thread/turn-fold.ts
 * and live-stream.ts draw them on the web: "Working for 12s" while the worker is in the turn, settling in
 * place to the office's label ("Worked for 23s", "Work details", "Stopped after 4s") once it ends, with
 * settled stretches folded under it and their pinned actions still showing.
 */
object ThreadTurnLine {
    /** Where a stretch's fold is kept open in the Thread's open choices. */
    const val KEY = "turn:"

    fun key(a: ThreadRow.Activity): String = KEY + a.id

    /** "23s", "2m 14s", "1h 5m": a turn's wall time in whole seconds, at least 1 (`turnDuration` in src/shared/thread-status.ts). */
    fun duration(ms: Long): String {
        val seconds = maxOf(1L, ms / 1000)
        if (seconds < 60) return "${seconds}s"
        val minutes = seconds / 60
        if (minutes < 60) return "${minutes}m ${seconds % 60}s"
        return "${minutes / 60}h ${minutes % 60}m"
    }

    /** Finished work folds under its line; running work and a stretch the worker is asking in show their steps. */
    fun folds(a: ThreadRow.Activity, asking: Boolean): Boolean = a.turn != null && !a.live && !asking

    /** A stretch that doesn't fold still carries its turn's line when it is the turn's first. */
    fun heads(a: ThreadRow.Activity, asking: Boolean): Boolean = !folds(a, asking) && a.turn?.first == true

    /** The running turn's first stretch carries the clock. */
    fun ticks(turn: ThreadTurnFold): Boolean = turn.current && turn.first

    /** The line's words; [elapsedMs] is the running turn's time so far, null while its clock must not tick. */
    fun label(turn: ThreadTurnFold, elapsedMs: Long?): String = when {
        !ticks(turn) -> turn.label
        elapsedMs != null -> "Working for ${duration(elapsedMs)}"
        else -> "Working"
    }

    /** What the line says to TalkBack: never the ticking time. */
    fun spoken(turn: ThreadTurnFold): String = if (ticks(turn)) "Working" else turn.label

    /** The row's pinned actions in order, each with its block, for under a shut fold. */
    fun pinned(a: ThreadRow.Activity): List<Pair<ThreadBlock.Tools, ThreadModelAction>> {
        val ids = a.turn?.pinned?.toSet().orEmpty()
        if (ids.isEmpty()) return emptyList()
        return a.blocks.filterIsInstance<ThreadBlock.Tools>().flatMap { b -> b.actions.filter { it.id in ids }.map { b to it } }
    }

    /**
     * The open choices that show every change to [edit]'s file in place: the fold over each stretch
     * holding one, the Script step around it, and the change's own row (keyed as the File Change card
     * keys it: the action id, or `actionId:index` for a call that changed several files).
     */
    fun reveal(edit: ThreadTurnEdit, rows: List<ThreadRow>): Map<String, Boolean> {
        val out = LinkedHashMap<String, Boolean>()
        for (change in edit.changes) {
            val row = rows.firstOrNull { it.id == change.rowId } as? ThreadRow.Activity ?: continue
            out[key(row)] = true
            for (seg in row.stepSegments + row.segments) if (seg is ThreadSegment.Step && change.actionId in seg.actionIds) out[seg.id] = true
            val action = row.blocks.filterIsInstance<ThreadBlock.Tools>().flatMap { it.actions }.firstOrNull { it.id == change.actionId } ?: continue
            val changes = action.changes.orEmpty()
            changes.forEachIndexed { i, c -> if (c.path == edit.path) out[if (changes.size == 1) action.id else "${action.id}:$i"] = true }
        }
        return out
    }

    /** Whether the running turn's first stretch is on screen, carrying the clock. */
    fun headed(rows: List<ThreadRow>): Boolean = rows.any { it is ThreadRow.Activity && it.turn?.let { t -> ticks(t) } == true }

    /** What the newest live stretch is running, for [ThreadLive.phase]. */
    fun running(rows: List<ThreadRow>): ThreadLive.Running? {
        val tail = rows.lastOrNull() as? ThreadRow.Activity ?: return null
        val running = tail.running?.takeIf { tail.live } ?: return null
        return ThreadLive.Running(running, tail.runningMore)
    }

    /**
     * Whether the live line under the transcript shows [phase]. A blocking card and the setup card own
     * their states, and plain work is the turn line's once that is on screen. The phone draws neither
     * the streaming reply nor the live thought, so unlike the web the line speaks for them.
     */
    fun showsLive(phase: ThreadLive.Phase, rows: List<ThreadRow>): Boolean = when (phase.kind) {
        ThreadLive.PhaseKind.Blocked -> false
        ThreadLive.PhaseKind.Reply, ThreadLive.PhaseKind.Thinking -> true
        ThreadLive.PhaseKind.Working -> !headed(rows)
        else -> phase.line
    }
}
