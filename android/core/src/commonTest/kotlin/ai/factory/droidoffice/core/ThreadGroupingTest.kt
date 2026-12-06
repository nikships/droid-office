package ai.factory.droidoffice.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ThreadGroupingTest {

    private fun activity(
        id: String = "activity:th1",
        sourceIds: List<String> = listOf("th1", "t1", "th2", "t2"),
        stepSegments: List<ThreadSegment> = emptyList(),
        live: Boolean = false,
    ) = ThreadRow.Activity(
        id = id,
        from = 1,
        to = sourceIds.size.toLong(),
        sourceIds = sourceIds,
        label = "Read 2 files · Edited a file",
        state = if (live) ActivityState.Working else ActivityState.Complete,
        live = live,
        blocks = emptyList(),
        segments = emptyList(),
        stepSegments = stepSegments,
    )

    @Test
    fun groupsToolStepsAcrossThinkingBlocksIntoOneLineWhenEnabled() {
        val steps = listOf(
            ThreadSegment.Thought("th1"),
            ThreadSegment.Step("step:s1:0", listOf("t1"), "Inspect references", count = 1, failed = 0, live = false, open = false),
            ThreadSegment.Thought("th2"),
            ThreadSegment.Step("step:s2:0", listOf("t2"), "Apply edits", count = 1, failed = 0, live = false, open = false),
        )

        assertTrue(ThreadView.shouldFoldActivity(steps, groupToolSteps = true))
        assertFalse(ThreadView.shouldFoldActivity(steps, groupToolSteps = false))
    }

    @Test
    fun groupsNonScriptToolsSeparatedByThinkingBlocksWhenEnabled() {
        val segs = listOf(
            ThreadSegment.Tool("tools:t1", "t1"),
            ThreadSegment.Thought("th1"),
            ThreadSegment.Tool("tools:t2", "t2"),
        )

        assertTrue(ThreadView.shouldFoldActivity(segs, groupToolSteps = true))
        assertFalse(ThreadView.shouldFoldActivity(segs, groupToolSteps = false))
    }

    @Test
    fun leavesSingleSegmentsUnwrapped() {
        val singleThought = listOf(ThreadSegment.Thought("th1"))
        val singleStep = listOf(ThreadSegment.Step("step:s1:0", listOf("t1"), "Run checks", count = 1, failed = 0, live = false, open = false))
        val singleExplore = listOf(ThreadSegment.Explore("explore:t1", listOf("tools:t1"), listOf("t1"), "Explored", "2 files", live = false, open = false))
        val singleTool = listOf(ThreadSegment.Tool("tools:t1", "t1"))

        assertFalse(ThreadView.shouldFoldActivity(emptyList(), groupToolSteps = true))
        assertFalse(ThreadView.shouldFoldActivity(singleThought, groupToolSteps = true))
        assertFalse(ThreadView.shouldFoldActivity(singleStep, groupToolSteps = true))
        assertFalse(ThreadView.shouldFoldActivity(singleExplore, groupToolSteps = true))
        assertFalse(ThreadView.shouldFoldActivity(singleTool, groupToolSteps = true))
    }

    @Test
    fun foldedActivityOpenStatePreservesUserChoiceAndPendingPermissions() {
        val segs = listOf(
            ThreadSegment.Step("step:s1:0", listOf("t1"), "Inspect", count = 1, failed = 0, live = false, open = false),
            ThreadSegment.Thought("th1"),
        )
        val row = activity(id = "activity:t1", sourceIds = listOf("t1", "th1"), stepSegments = segs)
        val choices = HashMap<String, Boolean>()

        // Starts closed by default.
        assertFalse(ThreadView.Open.foldedActivity(row, segs, hasPending = false, asking = false, choices = choices))
        // Opens automatically when waiting for permission (and not in AskUser mode).
        assertTrue(ThreadView.Open.foldedActivity(row, segs, hasPending = true, asking = false, choices = choices))
        assertFalse(ThreadView.Open.foldedActivity(row, segs, hasPending = true, asking = true, choices = choices))

        // Opening persists across earlier-page id shifts via sourceIds.
        choices += ThreadView.Open.toggleFolded(row, currentOpen = false)
        assertTrue(ThreadView.Open.foldedActivity(row, segs, hasPending = false, asking = false, choices = choices))
        val shifted = row.copy(id = "activity:earlier", sourceIds = listOf("earlier", "t1", "th1"))
        assertTrue(ThreadView.Open.foldedActivity(shifted, segs, hasPending = false, asking = false, choices = choices))

        // Closing explicitly overrides an open child segment and holds across id shifts.
        choices["step:s1:0"] = true
        choices += ThreadView.Open.toggleFolded(row, currentOpen = true)
        assertFalse(ThreadView.Open.foldedActivity(row, segs, hasPending = true, asking = false, choices = choices))
        assertFalse(ThreadView.Open.foldedActivity(shifted, segs, hasPending = true, asking = false, choices = choices))
        assertEquals(false, choices[row.id])

        // If a user opened a lone segment before a second segment arrived, the newly folded row stays open.
        val childOnlyChoices = mapOf("step:s1:0" to true)
        assertTrue(ThreadView.Open.foldedActivity(row, segs, hasPending = false, asking = false, choices = childOnlyChoices))
    }
}
