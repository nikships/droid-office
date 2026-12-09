package ai.factory.droidoffice.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** A live turn's steps are list rows. One list item used to compose every one of them. */
class ThreadListTest {
    private fun read(id: String) = ThreadModelAction(
        id = id,
        title = "Read $id",
        category = "read",
        state = ActivityState.Complete,
        status = "",
        result = "Result",
        verb = "Read",
        subject = "$id.ts",
    )

    private fun reads(n: Int, live: Boolean, open: Boolean): ThreadRow.Activity {
        val actions = (1..n).map { read("r$it") }
        val block = ThreadBlock.Tools("tools:r1", "Read $n files", if (live) ActivityState.Working else ActivityState.Complete, live = live, actions = actions)
        val explore = ThreadSegment.Explore(
            id = "explore:r1",
            blockIds = listOf(block.id),
            actionIds = actions.map { it.id },
            action = if (live) "Exploring" else "Explored",
            details = "$n files",
            live = live,
            open = open,
        )
        return ThreadRow.Activity(
            id = "activity:u1",
            from = 1,
            to = n.toLong(),
            sourceIds = listOf("u1") + actions.map { it.id },
            label = "Read $n files",
            state = if (live) ActivityState.Working else ActivityState.Complete,
            live = live,
            blocks = listOf(block),
            segments = listOf(explore),
            turn = ThreadTurnFold("u1", first = true, current = live, label = if (live) "Work details" else "Worked for 23s", durationMs = if (live) null else 23_000),
        )
    }

    @Test
    fun aLiveTurnOf200ReadsIsRowsInsteadOfOneItem() {
        val live = reads(200, live = true, open = true)
        val eager = ThreadList.eagerRows(live, asking = false, groupToolSteps = true)
        val items = ThreadList.items(listOf(live), asking = false, groupToolSteps = true)
        // The turn line, the exploration line, and each read. One list item composed all of them.
        assertEquals(202, eager)
        assertEquals(202, items.size)
        assertEquals("activity:u1", items.first().key)
        assertTrue(items.drop(2).all { it is ThreadList.Child })
        // A window composes the rows it can show, not the whole turn.
        assertEquals(8, ThreadList.composedInWindow(items.size, 8))
        assertEquals(202, ThreadList.composedInWindow(eager, eager))
    }

    @Test
    fun appendingAReadKeepsEveryEarlierKey() {
        val before = ThreadList.items(listOf(reads(200, live = true, open = true)), asking = false, groupToolSteps = true)
        val after = ThreadList.items(listOf(reads(201, live = true, open = true)), asking = false, groupToolSteps = true)
        assertEquals(before.map { it.key }, after.dropLast(1).map { it.key })
        assertEquals(before.lastIndex, after.indexOfFirst { it.key == before.last().key })
        assertEquals("activity:u1/r201", after.last().key)
        assertEquals(after.lastIndex, ThreadList.followIndex(after))
        assertTrue(ThreadScroll.follows(following = true, back = false, fromBottom = 0f))
    }

    @Test
    fun aSettledTurnFoldsBackToTheSameActivityKey() {
        val live = ThreadList.items(listOf(reads(200, live = true, open = true)), asking = false, groupToolSteps = true)
        val settled = ThreadList.items(listOf(reads(200, live = false, open = false)), asking = false, groupToolSteps = true)
        assertEquals(listOf("activity:u1"), settled.map { it.key })
        assertEquals(live.first().key, settled.single().key)
        assertEquals(1, settled.count { it.key == "activity:u1" })
        // A step the owner was reading resolves to the folded row, and following stays on the bottom.
        val reading = live.last().key
        assertEquals(0, ThreadList.indexOfKey(settled, reading))
        assertEquals(settled.lastIndex, ThreadList.followIndex(settled))
        assertTrue(ThreadScroll.follows(following = true, back = false, fromBottom = 0f))
    }

    @Test
    fun aSettledStretchStaysOneRow() {
        val prompt = ThreadRow.Message("u1", 0, 0, ThreadRole.User, startsTurn = true)
        val work = reads(3, live = false, open = false)
        val items = ThreadList.items(listOf(prompt, work), asking = false, groupToolSteps = true)
        assertEquals(listOf("u1", "activity:u1"), items.map { it.key })
        assertEquals(1, ThreadList.indexOfRow(items, 1))
    }
}
