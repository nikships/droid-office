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
     * their states, and plain work is the turn line's once that is on screen. A thought with text is
     * drawn itself (`liveThought`), so the line does not also say "Thinking". A streaming reply still
     * has no body on the phone, so the line speaks for it.
     */
    fun showsLive(phase: ThreadLive.Phase, rows: List<ThreadRow>): Boolean = when (phase.kind) {
        ThreadLive.PhaseKind.Blocked -> false
        ThreadLive.PhaseKind.Reply -> true
        ThreadLive.PhaseKind.Thinking -> phase.line
        ThreadLive.PhaseKind.Working -> !headed(rows)
        else -> phase.line
    }

    /**
     * The thought being written, when this turn should draw it. Null once the conversation holds the
     * same text, so the live block and the saved thought are never both on screen.
     */
    fun liveThought(live: ThreadLive?, entries: List<ThreadEntry>): LiveThought? {
        if (live == null || live.status == ThreadLive.Status.Idle) return null
        val stream = live.stream ?: return null
        if (stream.kind != "thinking" || stream.text.isBlank()) return null
        if (thoughtLanded(stream.text, entries)) return null
        return LiveThought(stream.since, stream.text)
    }

    /** Letters and digits, like `textSignature` in src/shared/thread-live.ts, without Unicode normalization. */
    fun thoughtLanded(text: String, entries: List<ThreadEntry>): Boolean {
        val mine = signature(text).take(80)
        if (mine.isEmpty()) return false
        for (i in entries.lastIndex downTo 0) {
            val entry = entries[i]
            if (entry.role == ThreadRole.User && entry.kind == ThreadKind.Text) break
            if (entry.kind != ThreadKind.Thinking) continue
            val theirs = signature(entry.text.orEmpty())
            if (theirs.startsWith(mine) || mine.startsWith(theirs.take(80))) return true
        }
        return false
    }

    private fun signature(text: String) = buildString {
        for (ch in text) if (ch.isLetterOrDigit()) append(ch.lowercaseChar())
    }
}

/** A live thought drawn under the transcript until its session entry arrives. */
data class LiveThought(val since: Long, val text: String)
