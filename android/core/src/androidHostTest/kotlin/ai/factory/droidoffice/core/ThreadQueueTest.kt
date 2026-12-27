package ai.factory.droidoffice.core
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
class ThreadQueueTest {
    @Test
    fun receiptsRestoreWithoutMatchingOneUserMessageTwice() {
        val queue = ThreadQueue()
        queue.sync("session", emptyList())
        queue.sent("same", false)
        queue.sent("same", false)
        val entry = ThreadEntry.of(OfficeJson.parseToJsonElement("""{"id":"u1","seq":1,"role":"user","kind":"text","text":"same"}"""))!!
        queue.sync("session", listOf(entry))
        val restored = ThreadQueue(queue.snapshot())
        restored.sync("session", listOf(entry))
        assertEquals(1, restored.pending.size)
        val next = ThreadEntry.of(OfficeJson.parseToJsonElement("""{"id":"u2","seq":2,"role":"user","kind":"text","text":"same"}"""))!!
        restored.sync("session", listOf(entry, next))
        assertEquals(0, restored.pending.size)
        restored.sent("local receipt", false)
        restored.clear()
        assertEquals(0, restored.pending.size)
        assertEquals(0, ThreadQueue("malformed").pending.size)
    }
    @Test
    fun sameLocalQueueCasesAsTheWeb() {
        val file = javaClass.classLoader!!.getResource("thread-queue-golden.json")!!
        val fixture = OfficeJson.parseToJsonElement(file.readText()).jsonObject
        for (case in fixture.getValue("cases").jsonArray.map { it.jsonObject }) {
            val queue = ThreadQueue()
            for (step in case.getValue("steps").jsonArray.map { it.jsonObject }) {
                queue.sync(step.getValue("session").jsonPrimitive.content, step.getValue("entries").jsonArray.map { ThreadEntry.of(it)!! })
                for (send in step["sends"]?.jsonArray.orEmpty().map { it.jsonObject }) { queue.sent(send.getValue("text").jsonPrimitive.content, send.getValue("hasImage").jsonPrimitive.boolean) }
                assertEquals(case.getValue("name").jsonPrimitive.content, step.getValue("expected").jsonArray.map { it.jsonPrimitive.content }, queue.pending.map { it.text })
            }
        }
    }
    @Test
    fun panelSeparatesSteeringAndQueuedAndAvoidsTheftAndOverflowDoubleCount() {
        val queue = ThreadQueue()
        queue.sync("session", emptyList())
        queue.sent("Steer line one\nline two", false, 0, 1_000L, DroidQueue.Group.Steering)
        queue.sent("Queued line one\nline two", false, 0, 1_100L, DroidQueue.Group.Queued)
        queue.sent("Queued second", false, 0, 1_200L, DroidQueue.Group.Queued)
        val restored = ThreadQueue(queue.snapshot())
        val snap = DroidQueue.PendingSnapshot(
            items = listOf(
                DroidQueue.Pending(DroidQueue.Group.Steering, DroidQueue.Row("Steer line one", cut = false, more = 1)),
                DroidQueue.Pending(DroidQueue.Group.Steering, DroidQueue.Row("Queued line one", cut = true, more = 0)),
                DroidQueue.Pending(DroidQueue.Group.Queued, DroidQueue.Row("Queued line one", cut = false, more = 1)),
                DroidQueue.Pending(DroidQueue.Group.Queued, DroidQueue.Row("Terminal only", cut = true, more = 0)),
            ),
            moreSteering = 0,
            moreQueued = 1,
            reviewActive = false,
        )
        val panel = restored.panel(snap, 2_000L)
        assertEquals(2, panel.steeringTotal)
        assertEquals(3, panel.queuedTotal)
        assertEquals(listOf("Steer line one\nline two", "Queued line one"), panel.steering.map { it.text })
        assertEquals(listOf(false, true), panel.steering.map { it.preview })
        assertEquals(listOf("Queued line one\nline two", "Terminal only"), panel.queued.map { it.text })
        assertEquals(listOf(false, true), panel.queued.map { it.preview })
        restored.removeKey("droid:3:Terminal only")
        restored.promoteKey("droid:3:Terminal only", 2_050L)
        assertEquals(3, restored.pending.size)
        restored.promoteKey(panel.queued[0].key, 2_100L)
        val promoted = restored.panel(null, 2_100L)
        assertEquals(listOf("Steer line one\nline two", "Queued line one\nline two"), promoted.steering.map { it.text })
        assertEquals(listOf("Queued second"), promoted.queued.map { it.text })
        restored.removeKey(panel.steering[0].key)
        val removed = restored.panel(null, 2_200L)
        assertEquals(listOf("Queued line one\nline two"), removed.steering.map { it.text })
        assertEquals(listOf("Queued second"), removed.queued.map { it.text })
    }

    @Test fun whatTheOfficeGaveBackIsGoneThoughTheTerminalStillShowsIt() {
        val queue = ThreadQueue()
        val row = DroidQueue.PendingSnapshot(listOf(DroidQueue.Pending(DroidQueue.Group.Steering, DroidQueue.Row("Skip three", cut = false, more = 0))), 0, 0, false)
        queue.sent("Skip three", false, 0, 1_000L, DroidQueue.Group.Steering)
        assertEquals(1, queue.panel(row, 1_100L).total)
        queue.clear(1_200L)
        assertTrue(queue.panel(row, 1_300L).isEmpty)
        assertTrue(queue.panel(row, 3_000L).isEmpty)
        assertEquals(1, queue.panel(row, 3_300L).total)
        queue.clear(4_000L)
        queue.sent("Another", false, 0, 4_100L, DroidQueue.Group.Steering)
        assertEquals(listOf("Another"), queue.panel(null, 4_200L).items.map { it.text })
    }
    @Test fun aMessageThatIsInTheTranscriptHasLeftThePanelWhateverTheTerminalStillShows() {
        fun said(seq: Long, text: String) = ThreadEntry("e$seq", seq, ThreadRole.User, ThreadKind.Text, text = text)
        fun shown(queue: ThreadQueue, now: Long, vararg texts: String) = queue.panel(DroidQueue.PendingSnapshot(texts.map { DroidQueue.Pending(DroidQueue.Group.Steering, DroidQueue.Row(it, cut = false, more = 0)) }, 0, 0, false), now).steering.map { it.text }
        val queue = ThreadQueue()
        queue.sync("session", listOf(said(1, "Begin")), 10_000)
        repeat(2) { queue.sent("go on", false, 1, 10_010L + it, DroidQueue.Group.Steering) }
        assertEquals(listOf("go on", "go on"), shown(queue, 10_030, "go on", "go on"))
        queue.sync("session", listOf(said(1, "Begin"), said(2, "go on")), 10_040)
        assertEquals("only one of the two has arrived", listOf("go on"), shown(queue, 10_050, "go on", "go on"))
        queue.sync("session", listOf(said(1, "Begin"), said(2, "go on"), said(3, "go on"), said(4, "from the web")), 10_060)
        assertEquals("also what another companion sent", listOf("later"), shown(queue, 10_070, "go on", "from the web", "later"))
        assertEquals("the same words sent again later are a new message", listOf("go on"), shown(queue, 10_060 + ThreadQueue.GRACE_MS, "go on"))
        val opened = ThreadQueue()
        opened.sync("session", listOf(said(1, "go on")), 10_000)
        assertEquals("an old message with the same words says nothing", listOf("go on"), shown(opened, 10_010, "go on"))
    }
}
