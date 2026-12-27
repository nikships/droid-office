package ai.factory.droidoffice.core
import kotlin.test.*
class ThreadTurnLineTest {
    @Test
    fun turnTimesReadAsTheWebSaysThem() {
        assertEquals("0s", ThreadTurnLine.duration(0))
        assertEquals("1s", ThreadTurnLine.duration(1_000))
        assertEquals("Thought for 1s", ThreadTurnLine.thought(300))
        assertEquals("Thought", ThreadTurnLine.thought(null))
        assertEquals("23s", ThreadTurnLine.duration(23_900))
        assertEquals("1m 4s", ThreadTurnLine.duration(64_000))
        assertEquals("1h 5m", ThreadTurnLine.duration(3_900_000))
    }
    @Test fun aClockNeverStepsBackAsItsTurnEnds() {
        assertEquals("Worked for 22s", ThreadTurnLine.settled("Worked for 21s", 22_004))
        assertEquals("Worked for 1m 0s", ThreadTurnLine.settled("Worked for 59s", 60_010))
        assertEquals("Worked for 21s", ThreadTurnLine.settled("Worked for 21s", 20_900))
        assertEquals("Worked for 21s", ThreadTurnLine.settled("Worked for 21s", 300_000))
        assertEquals("Worked for 1h 5m", ThreadTurnLine.settled("Worked for 1h 5m", 3_901_000))
        assertEquals("Work details", ThreadTurnLine.settled("Work details", 5_000))
    }
}
