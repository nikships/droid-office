package ai.factory.droidoffice.core
import kotlin.test.*

/** The same cases as the web's, in tests/turn-running.test.ts. */
class TurnRunningTest {
    private fun TurnRunning.at(now: Long, busy: Boolean, shown: Boolean = false, coming: Boolean = false) = step(busy, TurnSigns(shown, coming), now)
    @Test fun controlsStayThoseOfARunningTurnFromThePromptUntilTheThreadSettlesIt() {
        val turn = TurnRunning(false)
        turn.expect(0)
        assertTrue(turn.running)
        assertEquals(
            listOf(true, true, true, true, false),
            listOf(turn.at(16, busy = false), turn.at(60, busy = false, coming = true), turn.at(600, busy = true, shown = true), turn.at(9_000, busy = true, shown = true), turn.at(9_100, busy = false)),
        )
    }
    @Test fun aWorkerItsHooksKeepBusyAfterTheTurnSettledIsReadyForTheNextMessage() {
        val turn = TurnRunning(true)
        turn.at(0, busy = true, shown = true)
        assertFalse(turn.at(100, busy = true)); assertFalse(turn.at(1_000, busy = true)); assertFalse(turn.at(2_000, busy = false))
        assertTrue(turn.at(3_000, busy = true), "the next turn, before its prompt is on record")
    }
    @Test fun aQueuedPromptThatStartsAtOnceRunsAgainAlthoughTheWorkerWasNeverIdle() {
        val turn = TurnRunning(true)
        turn.at(0, busy = true, shown = true); turn.at(100, busy = true)
        assertTrue(turn.at(200, busy = true, shown = true))
    }
    @Test fun aPromptThatNeverStartsATurnGivesTheControlsBack() {
        val turn = TurnRunning(false)
        turn.expect(0)
        assertTrue(turn.at(1_000, busy = false)); assertFalse(turn.at(5_000, busy = false))
        assertTrue(turn.at(6_000, busy = false, coming = true)); assertFalse(turn.at(11_000, busy = false), "the office let it go")
    }
    @Test fun aHiredWorkerKeepsRunningControlsBetweenStartingUpAndTakingItsPrompt() {
        val turn = TurnRunning(true)
        assertEquals(listOf(true, true, true, false), listOf(turn.at(0, busy = true, coming = true), turn.at(8_000, busy = false, coming = true), turn.at(9_000, busy = true, shown = true), turn.at(20_000, busy = false)))
    }
}
