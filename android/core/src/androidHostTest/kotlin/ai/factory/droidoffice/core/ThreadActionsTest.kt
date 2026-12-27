package ai.factory.droidoffice.core
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
class ThreadQueuePanelTest {
    @Test fun groupsSteeringAndQueuedAndKeepsThisPhonesWholeText() {
        val queue = ThreadQueue()
        queue.sent("hello whole text", hasImage = false, after = 0)
        val droid = DroidQueue.PendingSnapshot(
            items = listOf(DroidQueue.Pending(DroidQueue.Group.Steering, DroidQueue.Row("steer now", cut = false, more = 0)), DroidQueue.Pending(DroidQueue.Group.Queued, DroidQueue.Row("hello", cut = true, more = 2))),
            moreSteering = 1,
            moreQueued = 3,
            reviewActive = true,
        )
        val panel = queue.panel(droid)
        assertEquals(1, panel.steering.size)
        assertEquals("steer now", panel.steering[0].text)
        assertEquals("hello whole text", panel.queued[0].text)
        assertEquals(0, panel.queued[0].index)
        assertEquals(6, panel.total)
        assertTrue(panel.review)
    }
}
class ThreadSearchTest {
    private val rows = listOf(ThreadRow.Message("u1", 1, 1, ThreadRole.User, false), ThreadRow.Notice("n1", 2, 2, ThreadRole.System, "Build", NoticeTone.Quiet), ThreadRow.Message("a1", 3, 3, ThreadRole.Assistant, true))
    private val texts = mapOf("u1" to "Fix the build, then build again", "a1" to "The BUILD passes")
    @Test fun findsEveryPlaceInReadingOrderIgnoringCase() {
        val m = ThreadSearch.find(rows, { texts[it.id] }, " build ")
        assertEquals(listOf(ThreadSearch.Match("u1", 8), ThreadSearch.Match("u1", 20), ThreadSearch.Match("a1", 4)), m)
        assertEquals(emptyList<ThreadSearch.Match>(), ThreadSearch.find(rows, { texts[it.id] }, "  "))
    }
    @Test fun stepsWrapAround() {
        assertEquals(1, ThreadSearch.step(0, 3, 1))
        assertEquals(0, ThreadSearch.step(2, 3, 1))
        assertEquals(2, ThreadSearch.step(0, 3, -1))
        assertEquals(0, ThreadSearch.step(0, 0, 1))
    }
}
