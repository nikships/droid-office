package ai.factory.droidoffice.core
import kotlin.test.*

class ThreadChangeTest {
    private fun items(vararg keys: String) = keys.map { ThreadItem.Group(it, 0, it, "", open = false) }
    private fun merged(shown: List<ThreadItem>, next: List<ThreadItem>, vararg leaving: String) = ThreadChange.merge(shown, next, leaving.toSet()).map { it.key }

    @Test fun rowsThatLeaveKeepTheirPlaceWhileTheyClose() {
        assertEquals(listOf("ask", "turn", "a", "b", "say", "c", "reply"), merged(items("ask", "turn", "a", "b", "say", "c"), items("ask", "turn", "say", "reply"), "a", "b", "c"))
        assertEquals(listOf("a", "turn"), merged(items("a", "turn"), items("turn"), "a"))
        assertEquals(listOf("turn", "say"), merged(items("turn", "a", "say"), items("turn", "say")), "a row that was not on screen just goes")
    }
    @Test fun aMessageBetweenStepsSplitsWhatFoldsTogether() = assertEquals(listOf(listOf("a", "b"), listOf("c")), ThreadChange.runs(items("turn", "a", "b", "say", "c", "reply"), setOf("a", "b", "c")))

    private fun curtain(opening: Boolean) = ThreadCurtain(listOf("a", "b", "c"), opening).apply { measured("a", 40); measured("b", 100); measured("c", 60) }
    private fun ThreadCurtain.heights() = listOf("a", "b", "c").map(::shown)
    @Test fun oneEdgeTravelsOverAllRows() {
        val closing = curtain(opening = false)
        assertEquals(listOf(40, 100, 60), closing.heights())
        var last = 200
        while (!closing.done) {
            closing.step(8.0)
            val now = closing.heights()
            assertTrue(now.sum() <= last, "never grows again"); last = now.sum()
            // Everything above the edge is whole and everything below it is gone.
            assertTrue(now[2] == 0 || now[1] == 100); assertTrue(now[1] == 0 || now[0] == 40)
        }
        assertEquals(0, last)
        val opening = curtain(opening = true)
        assertEquals(listOf(0, 0, 0), opening.heights())
        while (!opening.done) opening.step(8.0)
        assertEquals(listOf(40, 100, 60), opening.heights())
    }
    @Test fun turningBackHalfwayContinuesFromWhereItIs() {
        val curtain = curtain(opening = true)
        repeat(12) { curtain.step(8.0) }
        val half = curtain.heights()
        curtain.turn(open = false)
        assertEquals(half, curtain.heights())
        while (!curtain.done) curtain.step(8.0)
        assertEquals(0, curtain.heights().sum())
    }
    @Test fun whatStillGrowsWhileRowsCloseIsDoneWhenTheyAre() {
        // An answer with 150 px to come and 80 px more arriving, over a fold of 700.
        val fold = ThreadCurtain(listOf("a"), opening = false).apply { measured("a", 700) }
        val rest = ThreadFollow().apply { grew(150f) }
        var page = -1f
        val places = ArrayList<Float>()
        while (!fold.done) {
            rest.step(16.0, fold.step(16.0))
            if (places.size < 5) rest.grew(16f)
            page = 700f - fold.shown("a") + rest.gap
            places += page
        }
        assertTrue(rest.resting)
        assertEquals(places.sorted(), places.toList(), "the page moves one way only")
    }
}
