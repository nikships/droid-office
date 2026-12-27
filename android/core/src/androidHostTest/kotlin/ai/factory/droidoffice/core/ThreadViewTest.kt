package ai.factory.droidoffice.core
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
class ThreadViewTest {
    private fun activity(sources: List<String>, live: Boolean = false, failed: List<ThreadFailure> = emptyList(), label: String = "Read 2 files", open: Boolean = false) = ThreadRow.Activity(
        id = "activity:${sources.first()}", from = 1, to = sources.size.toLong(), sourceIds = sources, label = label,
        state = if (live) ActivityState.Working else ActivityState.Complete, live = live, open = open, failed = failed,
    )
    private fun action(id: String = "tool:1", arguments: ThreadArgumentsRef? = null, result: String = "Result") =
        ThreadModelAction(id = id, title = "Ran the tests", category = "command", state = ActivityState.Complete, status = "", arguments = arguments, result = result)
    private fun tool(input: String?, output: String? = "ok") = ThreadEntry("tool:1", 1, ThreadRole.Assistant, ThreadKind.Tool, name = "Execute", input = input, output = output)
    private fun change(vararg lines: ThreadDiffLine) = ThreadFileChange(path = "src/a.ts", shortPath = "src/a.ts", kind = FileChangeKind.Modified, additions = 1, deletions = 1, generated = false, lines = lines.toList())
    @Test
    fun anAnchoredEditOpensAtItsRealLineAndAnUnanchoredOneOpensWithoutALine() {
        val anchored = change(
            ThreadDiffLine(DiffLineKind.Hunk, "@@ -900,2 +900,2 @@"),
            ThreadDiffLine(DiffLineKind.Ctx, "fun target() {", oldLine = 900, newLine = 900),
            ThreadDiffLine(DiffLineKind.Del, "  1", oldLine = 901),
            ThreadDiffLine(DiffLineKind.Add, "  2", newLine = 901),
        )
        assertTrue(ThreadView.numbered(anchored))
        assertEquals(900, ThreadView.targetLine(anchored))
        val deletionOnly = change(ThreadDiffLine(DiffLineKind.Hunk, "@@ -12,1 +11,0 @@"), ThreadDiffLine(DiffLineKind.Del, "gone", oldLine = 12))
        assertEquals(12, ThreadView.targetLine(deletionOnly))
        assertEquals(42, ThreadView.targetLine(change(ThreadDiffLine(DiffLineKind.Hunk, "@@ -0,0 +42,5 @@"))))
        val unanchored = change(ThreadDiffLine(DiffLineKind.Hunk, "@@"), ThreadDiffLine(DiffLineKind.Del, "  1"), ThreadDiffLine(DiffLineKind.Add, "  2"))
        assertFalse(ThreadView.numbered(unanchored))
        assertNull(ThreadView.targetLine(unanchored))
    }
    @Test
    fun changedPathsOpenOnlyInsideTheWorkersWorkspace() {
        assertEquals("src/a.ts", ThreadView.workspacePath("src/a.ts", null))
        assertEquals("src/client/style.css", ThreadView.workspacePath("/Users/nik/repos/droid-office/.droid-office/worktrees/pixel-1662/src/client/style.css", null))
        assertEquals("src/server/server.ts", ThreadView.workspacePath("/Users/nik/repos/droid-office/src/server/server.ts", "/Users/nik/repos/droid-office/"))
        assertNull(ThreadView.workspacePath("/etc/hosts", "/Users/nik/repos/droid-office"))
        assertNull(ThreadView.workspacePath("/Users/nik/repos/droid-office/src/a.ts", null))
        assertNull(ThreadView.workspacePath("../outside.ts", null))
        assertNull(ThreadView.workspacePath(".git/config", null))
        assertNull(ThreadView.workspacePath("  ", null))
    }
    @Test
    fun anActivityIsFoundByAnyEntryItStandsFor() {
        val rows = listOf(ThreadRow.Message("m1", 1, 1, ThreadRole.User, false), activity(listOf("a", "b", "c")), ThreadRow.Notice("n1", 5, 5, ThreadRole.System, "Turn cancelled", NoticeTone.Quiet))
        assertEquals(0, ThreadView.rowOf(rows, "m1"))
        assertEquals(1, ThreadView.rowOf(rows, "c"))
        assertEquals(1, ThreadView.rowOf(rows, "activity:a"))
        assertEquals(2, ThreadView.rowOf(rows, "n1"))
        assertEquals(-1, ThreadView.rowOf(rows, "gone"))
    }
    @Test
    fun argumentsResolveAsTheOfficeResolvesThem() {
        val json = "{\n  \"command\": \"  npm test \",\n  \"n\": 3\n}"
        assertEquals("npm test", ThreadArgumentsRef("Command", "command").text(json))
        assertEquals(json.trim(), ThreadArgumentsRef("Arguments", "n").text(json))
        assertEquals(json.trim(), ThreadArgumentsRef("Arguments", "missing").text(json))
        assertEquals(json.trim(), ThreadArgumentsRef("Arguments").text(json))
        assertEquals("*** Begin Patch", ThreadArgumentsRef("Patch", ".").text("\"*** Begin Patch\""))
        assertEquals("[1,2]", ThreadArgumentsRef("Arguments", "command").text("[1,2]"))
        assertEquals("ls -la", ThreadArgumentsRef("Arguments", ".").text(" ls -la "))
        assertEquals("", ThreadArgumentsRef("Arguments", "command").text(null))
    }
    @Test
    fun aCallsDetailsComeFromItsEntryOrSayToLoadEarlier() {
        val ref = ThreadArgumentsRef("Command", "command")
        assertEquals(ThreadView.Detail.NotLoaded, ThreadView.detail(action(arguments = ref), null))
        assertEquals(ThreadView.Detail.Shown("Command" to "npm test", "Result", "ok", recorded = true), ThreadView.detail(action(arguments = ref), tool("{\"command\":\"npm test\"}")))
        assertEquals(ThreadView.Detail.Shown(null, "Error", ThreadView.NO_RESULT, recorded = false), ThreadView.detail(action(result = "Error"), tool("{}", output = null)))
        assertEquals("Load earlier messages to see what this call was given and returned.", ThreadView.NOT_LOADED)
        assertEquals("No result recorded in this session.", ThreadView.NO_RESULT)
    }
    @Test
    fun aCallsPicturesComeWithItsResultWithoutTheirPlaceholderLines() {
        val read = tool("{}", output = "Read icon.png\n[Image attachment]").copy(images = listOf(ThreadImage("2210.0.1.deadbeef", "image/png", 192, 192)))
        assertEquals(ThreadView.Detail.Shown(null, "Result", "Read icon.png", recorded = true, images = read.images), ThreadView.detail(action(), read))
        val only = tool("{}", output = "[Image attachment]").copy(images = read.images)
        assertEquals(ThreadView.Detail.Shown(null, "Result", "", recorded = true, images = read.images), ThreadView.detail(action(), only))
        assertEquals("[Image attachment]", ThreadView.outputText(tool("{}", output = "[Image attachment]")))
        assertEquals(ThreadView.Detail.Shown(null, "Result", "Read icon.png\n[Image attachment]", recorded = true), ThreadView.detail(action(), read, pictures = false))
    }
    @Test
    fun picturesAreReadFromTheSnapshotTheOfficeSends() {
        val msg = Protocol.decode(
            """{"t":"thread.snapshot","workerId":"w1","request":"r1","sessionId":"s1","hasMore":false,"entries":[
              {"id":"ask:1","seq":1,"role":"user","kind":"notice","text":"[Image attachment]","images":[{"id":"410.1.x.0a1b2c3d","type":"image/jpeg","width":540,"height":1200}]},
              {"id":"tool:read-1","seq":2,"role":"assistant","kind":"tool","name":"Read","input":"{}","output":"[Image attachment]","images":[
                {"id":"2210.0.0.deadbeef","type":"image/png"},{"id":"bad","type":"image/svg+xml"},{"type":"image/png"},{"id":"huge","type":"image/png","width":0,"height":9}
              ]}]}""",
        ) as ServerMsg.ThreadSnapshot
        assertEquals(listOf(ThreadImage("410.1.x.0a1b2c3d", "image/jpeg", 540, 1200)), msg.entries[0].images)
        assertEquals(listOf(ThreadImage("2210.0.0.deadbeef", "image/png"), ThreadImage("huge", "image/png")), msg.entries[1].images)
    }
    @Test
    fun aThoughtShowsItsWholeTextOrItsPreview() {
        val t = ThreadBlock.Thought("th", "Considering", live = false)
        assertEquals("Considering", ThreadView.thought(t, null))
        assertEquals("Considering\nthe whole flow", ThreadView.thought(t, ThreadEntry("th", 1, ThreadRole.Assistant, ThreadKind.Thinking, text = "Considering\nthe whole flow")))
    }
    @Test
    fun latestPlanReadsTodoWriteAndMarksFinishedPlansStaleAfterNextUserPrompt() {
        val todoCall = ThreadEntry(
            id = "tool:todo-1",
            seq = 2,
            role = ThreadRole.Assistant,
            kind = ThreadKind.Tool,
            name = "TodoWrite",
            input = """{"todos":"1. [completed] Read specs\n2. [in_progress] Build cards\n3. [pending] Run tests"}""",
            output = "TODO List Updated",
        )
        val active = ThreadView.latestPlan(listOf(todoCall))!!
        assertEquals(1, active.done)
        assertEquals(3, active.total)
        assertEquals("Build cards", active.current)
        assertFalse(active.allDone)
        assertFalse(active.stale)
        val doneCall = todoCall.copy(
            id = "tool:todo-2",
            seq = 4,
            input = """{"todos":[{"status":"completed","content":"Read specs"},{"status":"completed","content":"Build cards"}]}""",
        )
        val finished = ThreadView.latestPlan(listOf(doneCall))!!
        assertTrue(finished.allDone)
        assertFalse(finished.stale)
        val nextPrompt = ThreadEntry("u2", 5, ThreadRole.User, ThreadKind.Text, text = "Now polish the diff view")
        assertTrue(ThreadView.latestPlan(listOf(doneCall), starting = true)!!.stale)
        assertFalse("open steps outlive a prompt on its way", ThreadView.latestPlan(listOf(todoCall), starting = true)!!.stale)
        assertTrue(ThreadView.latestPlan(listOf(doneCall, nextPrompt))!!.stale)
        assertFalse("open steps outlive a prompt", ThreadView.latestPlan(listOf(todoCall, nextPrompt))!!.stale)
    }
    @Test
    fun createdDocumentsAndPicturesAreDeliverables() {
        for (p in listOf("docs/spec.md", "notes.MARKDOWN", "site/index.html", "a.htm", "shot.PNG", "b.jpeg", "c.webp", "d.svg", "e.gif")) assertTrue(p, ThreadView.deliverable(p))
        for (p in listOf("src/app.ts", "README", "archive.md.zip", "docs.md/notes")) assertFalse(p, ThreadView.deliverable(p))
    }
    @Test
    fun withoutAChoiceTheModelsOpenFlagDecides() {
        assertFalse(ThreadView.Open.action(action(), emptyMap()))
        assertTrue(ThreadView.Open.action(action().copy(open = true), emptyMap()))
        assertFalse(ThreadView.Open.action(action().copy(open = true), mapOf("tool:1" to false)))
        val change = change()
        assertTrue(ThreadView.Open.change("t2", change, emptyMap()))
        assertFalse(ThreadView.Open.change("t2", change.copy(generated = true), emptyMap()))
        assertFalse(ThreadView.Open.change("t2", change.copy(open = false), emptyMap()))
        assertTrue(ThreadView.Open.change("t2", change.copy(open = false), mapOf("t2" to true)))
    }
}
