package ai.factory.droidoffice.core

/** What the page knows about a worker's turn, besides its status. [shown]: the Thread has a turn that hasn't settled, or its live line names a phase. [coming]: a prompt is on its way and nothing has started on it yet. */
data class TurnSigns(val shown: Boolean = false, val coming: Boolean = false)

/** Whether the controls are those of a running turn: on from the moment it is asked for until the Thread settles it, once each. */
class TurnRunning(busy: Boolean) {
    var running = busy
        private set
    private var seen = false
    private var over = false
    private var comingUntil = 0L
    /** A prompt was just sent. */
    fun expect(now: Long) { comingUntil = now + COMING_MS; running = true }
    /** [busy] is the worker's status. It trails the turn at both ends: hooks can keep a worker busy after its turn is over. */
    fun step(busy: Boolean, signs: TurnSigns, now: Long): Boolean {
        val due = signs.coming || now < comingUntil
        if (signs.shown) { seen = true; over = false; comingUntil = 0 } else if (seen) { seen = false; over = busy } else if (!busy) over = false
        running = signs.shown || due || (busy && !over)
        return running
    }
    companion object { const val COMING_MS = 4_000L }
}
