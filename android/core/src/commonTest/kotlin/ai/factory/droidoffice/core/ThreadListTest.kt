package ai.factory.droidoffice.core
import kotlin.test.*

class ThreadListTest {
    private val ask = ThreadRow.Message("u1", 1, 1, ThreadRole.User, false)
    private fun reply(id: String, seq: Long) = ThreadRow.Message(id, seq, seq, ThreadRole.Assistant, false)
    private fun turn(current: Boolean, steps: Int = 2, failed: Int = 0) = ThreadRow.Turn("turn:u1", 1, 1, "u1", current, if (current) "Working" else "Worked for 9s", steps, failed)
    private fun action(id: String) = ThreadModelAction(id = id, title = id, category = "read", state = ActivityState.Complete, status = "", result = "Result")
    private fun work(vararg ids: String, current: Boolean, pinned: List<String> = emptyList(), segments: List<ThreadSegment> = ids.map { if (it.startsWith("th")) ThreadSegment.Thought(it) else ThreadSegment.Tool("tools:$it", it) }) = ThreadRow.Activity(
        id = "activity:${ids.first()}", from = 2, to = 3, sourceIds = ids.toList(), label = "Read", state = ActivityState.Complete, live = current,
        blocks = ids.map { if (it.startsWith("th")) ThreadBlock.Thought(it, "Hm", live = false) else ThreadBlock.Tools("tools:$it", "Read", ActivityState.Complete, live = false, actions = listOf(action(it))) },
        segments = segments, turn = ThreadTurnRef("u1", current, pinned),
    )
    private fun entry(id: String, text: String, kind: ThreadKind = ThreadKind.Text) = ThreadEntry(id, 0, ThreadRole.Assistant, kind, text = text)
    private fun live(vararg pending: ThreadLive.Pending) = ThreadLive(1, 0, ThreadLive.Status.Pondering, pending = pending.toList())
    private fun text(id: String, text: String, until: Long? = null) = ThreadLive.Pending(id, ThreadLive.PendingKind.Text, text, 0, until)
    private fun thinking(id: String, text: String, until: Long? = null) = ThreadLive.Pending(id, ThreadLive.PendingKind.Thinking, text, 0, until)
    private fun keys(rows: List<ThreadRow>, live: ThreadLive? = null, adopted: Map<String, String> = emptyMap(), open: Map<String, Boolean> = emptyMap(), folds: Boolean = true) = ThreadList.build(ThreadList.Source(rows, emptyMap(), live, adopted, open::get, folds)).map { it.key }

    private val expanded = mapOf("turn:u1" to true)

    @Test fun officeGroupKeepsFailuresWhenFoldedAndShowsInputWhileWaiting() {
        val call = assertNotNull(ThreadPresentation.action(kotlinx.serialization.json.Json.parseToJsonElement("""{"id":"t1","officeTool":"office_look","icon":"eye","state":"working","arguments":{"label":"Input"}}""")))
        assertEquals(ToolCards.Glyph.Eye, ToolCards.glyph(call))
        val detail = assertIs<ThreadView.Detail.Shown>(ThreadView.detail(call, entry("t1", "").copy(input = "{}")))
        assertEquals("Input" to "{}", detail.arguments)
        assertEquals("Progress", detail.result)
        val group = ThreadSegment.Explore("g", listOf("b"), listOf("t1", "t2"), "Droid Office", "· 2 calls", live = true, open = true)
        val tools = ThreadBlock.Tools("b", "", ActivityState.Failed, live = true, actions = listOf(call, call.copy(id = "t2", state = ActivityState.Failed)))
        val row = work("t1", "t2", current = true, segments = listOf(group)).copy(blocks = listOf(tools))
        assertEquals(listOf("g", "t1", "t2"), keys(listOf(row)))
        val folded = ThreadList.build(ThreadList.Source(listOf(row), emptyMap(), open = { false })).single() as ThreadItem.Group
        assertTrue(folded.office)
        assertEquals(1, folded.failed)
        assertEquals("Running", folded.settled)
    }

    @Test fun aLandingKeepsEveryRowInItsPlaceUnderTheSameKey() {
        val before = keys(listOf(ask, turn(true), work("t1", current = true)), live(thinking("p1", "Hm", until = 3_000), text("p2", "All d")), open = expanded)
        assertEquals(listOf("u1", "turn:u1", "t1", "p1", "p2"), before)
        assertEquals(before, keys(listOf(ask, turn(true), work("t1", "th9", current = true), reply("a9", 4)), live(), adopted = mapOf("th9" to "p1", "a9" to "p2"), open = expanded))
        assertEquals(before, keys(listOf(ask, turn(true), work("t1", "th9", current = true)), live(text("p2", "All d")), adopted = mapOf("th9" to "p1"), open = expanded))
    }
    @Test fun aHiredWorkersPromptKeepsItsPlaceFromTheFirstFrameUntilLongAfterItWasSaved() {
        fun shown(rows: List<ThreadRow>, live: ThreadLive?, adopted: Map<String, String> = emptyMap()) = ThreadList.build(ThreadList.Source(rows, mapOf("u1" to ThreadEntry("u1", 0, ThreadRole.User, ThreadKind.Text, text = "Tidy up")), live, adopted, hired = "Tidy up")).first() as ThreadItem.Message
        val prompt = ThreadLive.Prompt("prompt:w:1", "Tidy up", 1)
        val first = shown(emptyList(), null)
        for (later in listOf(shown(emptyList(), live().copy(prompt = prompt)), shown(listOf(ask), live(), mapOf("u1" to prompt.id)), shown(listOf(ask, turn(true)), null))) {
            assertEquals(first.key, later.key); assertEquals("Tidy up", later.text); assertEquals(first.gap, later.gap)
        }
    }
    @Test fun aPromptOnItsWayHasItsTurnRowAndBothKeepTheirPlaceOnceSaved() {
        val prompt = ThreadLive.Prompt("prompt:w:9", "Again", 9)
        fun build(rows: List<ThreadRow>, live: ThreadLive?, adopted: Map<String, String> = emptyMap(), hired: String? = null, hiredAs: String? = null) = ThreadList.build(ThreadList.Source(rows, emptyMap(), live, adopted, hired = hired, hiredAs = hiredAs))
        val waiting = build(emptyList(), live().copy(prompt = prompt))
        assertEquals(listOf("prompt:w:9", "turn:prompt:w:9"), waiting.map { it.key })
        val turn = waiting.last() as ThreadItem.Turn
        assertFalse(turn.open); assertTrue(turn.row.current); assertEquals("Working", turn.row.label); assertNull(turn.row.startedAt); assertEquals(0, turn.row.steps)
        val saved = build(listOf(ask, turn(true)), live(), mapOf("u1" to prompt.id))
        assertEquals(waiting.map { it.key to it.gap }, saved.map { it.key to it.gap })
        val hired = build(emptyList(), null, hired = "Tidy up").map { it.key }
        assertEquals(hired, build(emptyList(), live().copy(prompt = prompt), hired = "Tidy up").map { it.key })
        assertEquals(hired, build(listOf(ask, turn(true)), live(), mapOf("u1" to prompt.id), hired = "Tidy up", hiredAs = "u1").map { it.key })
        // The turn goes on after its prompt has left the page, and a steer has become the first message there is.
        val steer = ThreadRow.Message("u7", 7, 7, ThreadRole.User, false)
        assertEquals(listOf(hired.last(), "u7"), build(listOf(turn(true), steer), live(), mapOf("u1" to prompt.id), hiredAs = "u1").map { it.key })
    }
    @Test fun aPromptThatWakesAWorkerFollowsItsHistoryAndIsAdoptedOnLanding() {
        val old = listOf(ask, turn(false), reply("a1", 4))
        val waking = keys(old, live().copy(prompt = ThreadLive.Prompt("prompt:w:9", "Again", 9)))
        assertEquals(listOf("u1", "turn:u1", "a1", "prompt:w:9", "turn:prompt:w:9"), waking)
        assertEquals(waking, keys(old + ThreadRow.Message("u2", 5, 5, ThreadRole.User, false) + ThreadRow.Turn("turn:u2", 5, 5, "u2", true, "Working", 0, 0), live(), adopted = mapOf("u2" to "prompt:w:9")))
    }
    @Test fun aThoughtInProgressBelongsToTheLiveLineUntilItIsFinished() {
        val rows = listOf(ask, turn(true, steps = 0))
        assertEquals(listOf("u1", "turn:u1"), keys(rows, live(thinking("p1", "Which file?"))))
        val done = ThreadList.build(ThreadList.Source(rows, emptyMap(), live(thinking("p1", "Which file?", until = 3_200)), open = expanded::get)).last() as ThreadItem.Thought
        assertEquals("p1", done.key); assertEquals(3_200L, done.tookMs)
    }
    @Test fun aSettledTurnKeepsItsMessagesAndPinnedStepsAndFoldsEveryOther() {
        val rows = listOf(ask, turn(false), work("t1", "t2", current = false, pinned = listOf("t2")), reply("a1", 4), work("th5", current = false))
        assertEquals(listOf("u1", "turn:u1", "t2", "a1"), keys(rows))
        val all = listOf("u1", "turn:u1", "t1", "t2", "a1", "th5")
        assertEquals(all, keys(rows, open = mapOf("turn:u1" to true)))
        assertEquals(all, keys(rows, folds = false))
        assertEquals(listOf("u1", "turn:u1", "t2", "a1"), keys(rows, open = mapOf("turn:u1" to false), folds = false))
    }
    @Test fun aRunningTurnStartsFoldedOnlyWhenGroupingIsEnabled() {
        val rows = listOf(ask, turn(true), work("t1", current = true))
        val pending = live(thinking("p1", "Hm", until = 3_000), text("p2", "All d"))
        val folded = listOf("u1", "turn:u1", "p2")
        val all = listOf("u1", "turn:u1", "t1", "p1", "p2")
        assertEquals(folded, keys(rows, pending))
        assertEquals(all, keys(rows, pending, open = expanded))
        assertEquals(all, keys(rows, pending, folds = false))
        assertEquals(folded, keys(rows, pending, open = mapOf("turn:u1" to false), folds = false))
    }
    @Test fun everyFileOfAPatchIsARowOfItsOwn() {
        fun patch(vararg paths: String) = action("t1").copy(card = ThreadCardKind.Change, changes = paths.map { ThreadFileChange(it, it, FileChangeKind.Modified, 1, 0, false) })
        fun changes(patch: ThreadModelAction) = ThreadList.build(ThreadList.Source(listOf(work("t1", current = true).copy(blocks = listOf(ThreadBlock.Tools("tools:t1", "Edit", ActivityState.Complete, live = false, actions = listOf(patch))))), emptyMap())).map { it.key to (it as ThreadItem.Tool).change }
        assertEquals(listOf("t1" to 0), changes(patch("a.kt")))
        assertEquals(listOf("t1:0" to 0, "t1:1" to 1), changes(patch("a.kt", "b.kt")))
    }
    @Test fun aGroupShowsItsStepsOnlyOnceTheReaderOpensIt() {
        val rows = listOf(ask, turn(true), work("t1", "t2", current = true, segments = listOf(ThreadSegment.Explore("explore:t1", listOf("tools:t1", "tools:t2"), listOf("t1", "t2"), "Read", "2 files", live = true, open = false))))
        assertEquals(listOf("u1", "turn:u1", "explore:t1"), keys(rows, open = expanded))
        assertEquals(listOf("u1", "turn:u1", "explore:t1", "t1", "t2"), keys(rows, open = expanded + mapOf("explore:t1" to true)))
    }
    @Test fun repeatedCommandsStandInTheFirstOnesPlaceUnlessTheReaderHasOneOpen() {
        val repeat = ThreadSegment.Repeat("repeat:t1", listOf("t1", "t2"), listOf("Read tests"), times = 2, failed = 1, live = true, open = false)
        val rows = listOf(work("t1", "t2", current = true, segments = listOf(repeat)))
        val group = ThreadList.build(ThreadList.Source(rows, emptyMap())).single() as ThreadItem.Group
        assertEquals(listOf("t1", "repeat:t1", "Read tests", "× 2"), listOf(group.key, group.id, group.action, group.details))
        assertEquals(1, group.failed)
        assertEquals(listOf("t1", "repeat:t1:first", "t2"), keys(rows, open = mapOf("repeat:t1" to true)))
        assertEquals(listOf("t1", "t2"), keys(rows, open = mapOf("t1" to true)))
        assertEquals(listOf("t1"), keys(rows, open = mapOf("t1" to true, "repeat:t1" to false)))
    }
    @Test fun onlyTheLastMessageOfAReplyClosesItAndNoneWhileMoreIsBeingWritten() {
        val rows = listOf(ask, reply("a1", 2), reply("a2", 3), ThreadRow.Message("u2", 4, 4, ThreadRole.User, false), reply("a3", 5))
        fun closing(live: ThreadLive? = null) = ThreadList.build(ThreadList.Source(rows, emptyMap(), live)).filterIsInstance<ThreadItem.Message>().filter { it.closes }.map { it.key }
        assertEquals(listOf("u1", "a2", "u2", "a3"), closing())
        assertEquals(listOf("u1", "a2", "u2"), closing(live(text("p1", "And"))))
    }
    @Test fun rowsThatDidNotChangeAreHandedBackAsTheyWere() {
        val rows = listOf(ask, turn(true), work("t1", current = true))
        fun build(live: ThreadLive) = ThreadList.build(ThreadList.Source(rows, mapOf("u1" to entry("u1", "Hi")), live, open = expanded::get))
        val first = build(live(text("p1", "The")))
        val next = ThreadList.reuse(first, build(live(text("p1", "The release"))))
        for (i in 0..2) assertSame(first[i], next[i])
        assertNotEquals(first[3], next[3])
        assertSame(next, ThreadList.reuse(next, build(live(text("p1", "The release")))))
    }
    @Test fun aTurnFoldsWhenItSettlesUnlessTheReaderOpenedSomethingInIt() {
        val before = listOf(ask, turn(true), work("t1", "th2", current = true))
        val after = listOf(ask, turn(false), work("t1", "th2", current = false))
        val settled = ThreadList.settled(before, after).single()
        assertEquals("turn:u1", settled.id)
        assertEquals(emptyList(), ThreadList.settled(after, after))
        fun touched(vararg open: String) = ThreadList.touched(after, settled, mapOf("th2" to "p1"), open.toSet())
        assertFalse(touched("t9", "thread.plan.bar"))
        for (key in listOf("t1", "p1", "t1:0")) assertTrue(touched(key), key)
    }
    @Test fun aPromptNothingHasStartedOnYetIsWorkedOnWithoutWords() {
        val prompt = ThreadLive.Prompt("prompt:w:9", "Again", 9)
        assertTrue(assertNotNull(ThreadList.line(live().copy(prompt = prompt))).saysNothing)
        assertEquals("Setting up its worktree", ThreadList.line(live().copy(prompt = prompt, phase = ThreadLive.Phase(ThreadLive.PhaseKind.Operation, "Setting up its worktree")))?.label)
    }
    @Test fun theLiveLineSaysThePhaseAndTheSentenceAThoughtHasReached() {
        fun line(kind: ThreadLive.PhaseKind, vararg pending: ThreadLive.Pending) = ThreadList.line(live(*pending).copy(phase = ThreadLive.Phase(kind, "Now")))
        assertNull(ThreadList.line(live()))
        assertTrue(ThreadLiveLine(ThreadLive.PhaseKind.Working, "Working").saysNothing); assertFalse(ThreadLiveLine(ThreadLive.PhaseKind.Working, "Planning next steps").saysNothing)
        assertEquals(ThreadLiveLine(ThreadLive.PhaseKind.Thinking, "Now", "Now I should read the config file.", "p"), line(ThreadLive.PhaseKind.Thinking, thinking("p", "First, **look around** the project.\n- Now I should read the `config` file.")))
        assertNull(line(ThreadLive.PhaseKind.Tool, thinking("p", "Something"))?.said)
        val over = assertNotNull(line(ThreadLive.PhaseKind.Thinking, thinking("p", "Something", until = 5)))
        assertNull(over.said); assertNull(over.thought)
        assertTrue(line(ThreadLive.PhaseKind.Thinking, thinking("p", "Something", until = 5), text("q", "First the tests.", until = 6))!!.saysNothing, "what was written since ends the thought")
        assertEquals("The build is broken because of a typo.", ThreadList.latestSentence("The build is broken because of a typo. So I"))
        assertEquals("Read both files.", ThreadList.latestSentence("**Plan**\n\nRead both files. Then compare"))
        assertEquals("Then compare the two clocks line by", ThreadList.latestSentence("Read both files. Then compare the two clocks line by li"))
        assertEquals("", ThreadList.latestSentence(""))
        assertEquals("", ThreadList.latestSentence("I'm "))
        assertEquals("Read both.", ThreadList.latestSentence("Read both."))
    }
}
