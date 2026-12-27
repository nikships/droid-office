package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.*
import java.util.ArrayDeque
import kotlin.coroutines.CoroutineContext
import kotlin.math.abs
import kotlin.random.Random
import kotlin.test.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*

/** The Thread's own motion in a real list, drawn frame by frame: 400 by 640 px, one px to a dp, 60 or 120 frames a second. */
class ThreadStageTest {
    private class Queue : CoroutineDispatcher() {
        private val tasks = ArrayDeque<Runnable>()
        override fun dispatch(context: CoroutineContext, block: Runnable) { synchronized(tasks) { tasks.addLast(block) } }
        fun run() { while (true) (synchronized(tasks) { tasks.pollFirst() } ?: return).run() }
    }
    /** [ink]: how tall each line of text stands, from the top. [lowest]: where the last one ends. */
    private class Shot(val pixels: IntArray, val rows: Map<String, IntRange>, val end: Float?, val ink: List<Int>, val lowest: Int) {
        val text = pixels.count { it == Ink }
        /** Where [key] is drawn, by its own ink. */
        fun top(key: String) = rows[key]?.first
    }
    private inner class Page(following: Boolean, val hz: Int) {
        val heights = mutableStateMapOf<String, Int>()
        var live by mutableStateOf(true)
        var card by mutableStateOf(false)
        var waiting by mutableStateOf<Boolean?>(null)
        var bar by mutableIntStateOf(0)
        var talking by mutableStateOf(false)
        val stage = ThreadStage(LazyListState(), Density(1f), mutableStateOf(following))
        private val queue = Queue()
        private val scene = ImageComposeScene(WIDTH, HEIGHT, Density(1f), queue) { Content() }
        private var time = 0L
        var items = emptyList<ThreadItem>()
            private set

        @Composable private fun Content() {
            LaunchedEffect(stage) { stage.run() }
            Column(Modifier.fillMaxSize().background(Color.Black)) {
                LazyColumn(Modifier.weight(1f).fillMaxWidth().then(stage.port).nestedScroll(stage.scrolling), stage.list, PaddingValues(top = 4.dp)) {
                    item(key = ThreadStage.HEAD) { Box(Modifier.fillMaxWidth().height(24.dp)) }
                    items(stage.rows, key = { it.key }, contentType = { it::class }) { row ->
                        ThreadPlace(stage, row.key) { if (row is ThreadItem.Message) Written(row) else if (talking && row is ThreadItem.Thought) Said() else Box(Modifier.fillMaxWidth().padding(top = row.gap.dp).height((heights[row.key] ?: 24).dp).background(Color.White)) }
                    }
                    item(key = "newer") { }
                    item(key = "live") { ThreadPlace(stage, "live") { Disclosed(!card, stays = true) { Box(Modifier.fillMaxWidth().height(36.dp)) { if (live && !card) Box(Modifier.size(12.dp).background(Color.Green)) } }; Disclosed(card) { Box(Modifier.fillMaxWidth().height(150.dp).background(Color.Blue)) } } }
                    item(key = "team") { ThreadPlace(stage, "team") { } }
                    item(key = "end") { Spacer(stage.under.height(16.dp)) }
                }
                Box(Modifier.fillMaxWidth().height((if (waiting == null) 80 + bar else 0).dp).background(Color.Red))
                waiting?.let { Box(Modifier.background(Color.Yellow).swapping(it, motion = true)) { Box(Modifier.fillMaxWidth().height((if (it) 60 else 110).dp)) } }
            }
        }
        /** Says what it holds, line by line, as a reply does. */
        @Composable private fun Written(row: ThreadItem.Message) {
            val text = stage.text(row.key)
            Column(Modifier.fillMaxWidth().padding(top = 10.dp), Arrangement.spacedBy(8.dp)) {
                (text?.blocks ?: Markdown.parse(row.text)).forEachIndexed { i, block ->
                    val count = text?.let { { it.shown(i) } }
                    fun List<Markdown.Span>.words() = joinToString("") { it.text }
                    when (block) {
                        is Markdown.Block.Heading -> Words(block.spans.words(), count, Modifier.padding(top = 4.dp))
                        is Markdown.Block.Item -> Words(block.spans.words(), count, Modifier.padding(start = 20.dp))
                        is Markdown.Block.Code -> Column(Modifier.fillMaxWidth().then(if (count == null) Modifier else Modifier.downTo { if (count() > 0) Float.MAX_VALUE else 0f })) { Words(block.language ?: "code", null, Modifier.padding(vertical = 13.dp)); Words(block.text, count, wraps = false) }
                        is Markdown.Block.Table -> {
                            val rows = listOf(block.header) + block.rows
                            Column(Modifier.fillMaxWidth().then(if (count == null) Modifier else Modifier.downTo { ThreadReveal.rows(block, count())?.let { if (it == block.rows.size) Float.MAX_VALUE else (it + 1) * 38f } ?: 0f })) { for (cells in rows) Words(cells.joinToString("  ") { it.words() }, null, Modifier.padding(vertical = 8.dp), wraps = false) }
                        }
                        else -> Words((block as Markdown.Block.Paragraph).spans.words(), count)
                    }
                }
            }
        }
        @Composable private fun Words(text: String, count: (() -> Int)?, modifier: Modifier = Modifier, wraps: Boolean = true) {
            val lines = remember { ThreadLines() }
            BasicText(text, modifier.wholeLines(lines, LocalThreadRoom.current, count), TextStyle(Color.White, 16.sp, lineHeight = 22.sp), lines.laid, softWrap = wraps)
        }
        /** One line in the middle of its row, as a step is. */
        @Composable private fun Said() = Box(Modifier.fillMaxWidth().height(48.dp), Alignment.CenterStart) { BasicText("HHHH", style = TextStyle(Color.White, 13.sp, lineHeight = 18.sp)) }
        /** Reads the text off every frame as well. */
        var reading = false
        private fun ink(bitmap: ImageBitmap): Pair<List<Int>, Int> {
            val all = IntArray(WIDTH * HEIGHT)
            bitmap.readPixels(all)
            val out = ArrayList<Int>()
            var run = 0
            var lowest = 0
            for (y in 0..HEIGHT) if (y < HEIGHT && all[y * WIDTH + WIDTH - 1] and 0xff == 0 && (0 until WIDTH).any { all[y * WIDTH + it] and 0xff > 100 }) run++ else { if (run in 1 until y && y != HEIGHT - 80 - bar) { out += run; lowest = y } else if (run > 0) lowest = y; run = 0 }
            return out to lowest
        }
        fun show(vararg rows: ThreadItem) = show(rows.toList())
        fun show(rows: List<ThreadItem>) { items = rows; stage.submit(rows, ThreadState()) }
        /** The next frame, [late] ms after it was due. */
        fun frame(late: Int = 0): Shot {
            time += 1_000_000_000L / hz + late * 1_000_000L
            queue.run()
            val image = scene.render(time)
            val bitmap = image.toComposeImageBitmap()
            val pixels = IntArray(HEIGHT)
            bitmap.readPixels(pixels, startX = 200, width = 1, height = HEIGHT, stride = 1)
            val (ink, lowest) = if (reading) ink(bitmap) else emptyList<Int>() to 0
            image.close()
            bitmap.asSkiaBitmap().close()
            val shot = Shot(pixels, stage.list.layoutInfo.visibleItemsInfo.associate { it.key as String to it.offset + 4..it.offset + 4 + it.size }, stage.fromEnd(), ink, lowest)
            queue.run()
            return shot
        }
        fun frames(n: Int) = List(n) { frame() }
        /** What Skia holds is outside the Java heap and only goes when Java collects, which it has no reason to do by itself. */
        fun close() {
            scene.close()
            System.gc()
        }
    }
    private fun page(following: Boolean = true, hz: Int = 60, block: Page.() -> Unit) { val page = Page(following, hz); try { page.block() } finally { page.close() } }
    private fun step(key: String) = ThreadItem.Thought(key, ThreadList.STEP_GAP, key, key)
    private fun turn(open: Boolean) = ThreadItem.Turn("turn", ThreadList.TURN_GAP, ThreadRow.Turn(id = "turn", from = 0, to = 0, turnId = "turn", label = if (open) "Working" else "Worked for 9s", steps = 9, failed = 0, current = open), open)

    /** Nothing alternates between frames, and once nothing is left to move two frames are the same. */
    private fun Page.comesToRest() {
        frames(hz)
        val still = frames(30)
        assertTrue(still.all { it.pixels.contentEquals(still[0].pixels) }, "the page still moves with nothing to show")
        assertTrue(still[0].text > 0, "the conversation is not on screen")
        assertTrue((still[0].end ?: Float.MAX_VALUE) <= 2f, "the end rests ${still[0].end} px below the screen")
    }
    private fun staysOnScreen(shots: List<Shot>, about: String) {
        fun same(a: Int, b: Int) = shots[a].pixels.contentEquals(shots[b].pixels)
        for ((i, shot) in shots.withIndex()) {
            assertTrue(shot.text > 0, "$about: frame $i shows none of the conversation: ${shots.subList(maxOf(0, i - 3), i + 1).map { it.rows }}")
            assertFalse(i >= 3 && same(i, i - 2) && same(i - 1, i - 3) && !same(i, i - 1), "$about: frame $i flips between two pictures")
        }
    }

    @Test fun aQuestionTakesThePlaceOfTheLiveLineInOneMotion() {
        for (hz in listOf(60, 120)) for (rows in listOf(3, 30)) page(hz = hz) {
            show(List(rows) { step("s$it") })
            frames(60)
            val key = "s${rows - 1}"
            val before = frame().top(key)!!
            card = true
            val asked = frames(hz)
            val up = asked.map { it.top(key)!! }
            assertTrue(up.zipWithNext().all { (a, b) -> b <= a }, "$hz fps, $rows rows: the page turned back as the card came: $up")
            assertEquals(150, asked.last().rows.getValue("live").run { last - first }, "the line still has room beside the card")
            staysOnScreen(asked, "a question")
            card = false
            val answered = frames(hz)
            val down = answered.map { it.top(key)!! }
            assertTrue(down.zipWithNext().all { (a, b) -> b >= a }, "$hz fps, $rows rows: the page turned back as the card left: $down")
            assertEquals(before, down.last(), "the live line didn't come back to its place")
            for (shot in answered) { val place = shot.rows["live"] ?: continue; assertTrue((place.last + 1 until HEIGHT - 80 - bar).none { shot.pixels[it] == Card }, "the card is drawn below the room it has left") }
        }
    }

    @Test fun moreThanAScreenfulArrivingMidGlideIsFollowedToItsEnd() = page {
        heights["prompt"] = 300
        show(step("prompt"), step("a"))
        frames(30)
        heights["reply"] = 200
        show(items + step("reply"))
        val shots = frames(20).toMutableList()
        heights["reply"] = 420
        shots += frames(3)
        show(items + List(60) { step("late$it") })
        shots += frames(4)
        bar = 56
        shots += frames(120)
        staysOnScreen(shots, "a screenful")
        assertTrue(shots.last().rows.keys.any { it == "late59" })
        comesToRest()
    }

    @Test fun noTurnOfWorkLosesThePageOrLeavesItMoving() {
        for (seed in 1..40) page(hz = if (seed % 2 == 0) 120 else 60) {
            val random = Random(seed)
            var n = 0
            heights["prompt"] = 140
            show(step("prompt"), turn(open = true))
            frames(20)
            val shots = ArrayList<Shot>()
            repeat(400) {
                if (random.nextInt(6) == 0) {
                    val rows = items
                    when (random.nextInt(8)) {
                        0 -> { heights["m$n"] = 20 + random.nextInt(80); show(rows + step("m${n++}")) }
                        1 -> show(rows + List(1 + random.nextInt(3)) { step("a${n++}") })
                        2 -> rows.last().key.let { if (it != "turn") heights[it] = 20 + random.nextInt(if (seed % 3 == 0) 900 else 90) }
                        3 -> if (rows.size > 4) { val from = 2 + random.nextInt(rows.size - 3); show(rows.take(from) + step("g${n++}") + rows.drop(from + 1 + random.nextInt(3))) }
                        4 -> live = !live
                        5 -> bar = listOf(0, 40, 56).random(random)
                        6 -> { val open = rows[1] is ThreadItem.Turn && (rows[1] as ThreadItem.Turn).open; show(rows.take(1) + turn(!open) + (if (open) rows.takeLast(1).filter { it !is ThreadItem.Turn } else rows.drop(2))) }
                        7 -> if (seed % 3 == 1) show(rows + List(40) { step("b${n++}") })
                    }
                }
                shots += frame()
                if (stage.rows.size > 60 && items.size > 8) show(items.take(2) + items.takeLast(6))
            }
            staysOnScreen(shots, "seed $seed")
            for ((i, shot) in shots.withIndex()) assertTrue((shot.end ?: 0f) <= 1f || !stage.following, "seed $seed: frame $i left the end ${shot.end} px behind")
            comesToRest()
        }
    }

    @Test fun aReaderWhoLeftTheEndKeepsTheirPlace() = page {
        show(List(80) { step("row$it") })
        frames(30)
        stage.detach()
        stage.list.requestScrollToItem(30, 7)
        frames(10)
        val held = "row31"
        val place = frame().top(held)
        assertNotNull(place)
        val random = Random(4)
        for (i in 0 until 200) {
            if (i % 9 == 0) when (random.nextInt(4)) {
                0 -> show(items + step("new$i"))
                1 -> heights["row79"] = 20 + random.nextInt(300)
                2 -> show(items.filter { it.key != "row${random.nextInt(20)}" })
                3 -> live = !live
            }
            assertTrue(abs((frame().top(held) ?: -999) - place) <= 1, "frame $i moved the reader's place")
        }
    }

    @Test fun aTurnThatEndsFoldsInOneMotionUnderAnEndThatStaysPut() = page {
        heights["prompt"] = 200
        heights["reply"] = 260
        show(listOf(step("prompt"), turn(open = true)) + List(12) { step("step$it") } + step("reply"))
        frames(40)
        show(step("prompt"), turn(open = false), step("reply"))
        val shots = frames(40)
        val replies = shots.map { assertNotNull(it.top("reply")) }
        val ends = shots.map { it.rows.getValue("end").last }
        val turns = shots.mapNotNull { it.top("turn") }
        assertTrue(turns.zipWithNext().all { (a, b) -> b >= a } || turns.zipWithNext().all { (a, b) -> b <= a }, "the turn's row turns back: $turns")
        assertTrue(replies.zipWithNext().all { (a, b) -> b <= a }, "the reply turns back: $replies")
        assertTrue(ends.zipWithNext().all { (a, b) -> b <= a }, "the end turns back: $ends")
        assertEquals(replies[16], replies.last(), "the fold takes longer than it may")
        comesToRest()
    }

    @Test fun withoutMotionThePageIsAtRestOneFrameAfterEachChange() = page {
        stage.motion = false
        heights["prompt"] = 200
        show(listOf(step("prompt"), turn(open = true)) + List(12) { step("step$it") })
        frames(4)
        for (change in listOf({ show(items + List(9) { step("more$it") }) }, { heights["more8"] = 500 }, { show(step("prompt"), turn(open = false), step("more8")) }, { stage.detach(); stage.jump() })) {
            change()
            frames(2)
            val still = frames(5)
            assertTrue(still.all { it.pixels.contentEquals(still[0].pixels) }, "the page still moves")
            assertTrue((still[0].end ?: 999f) <= 1f)
        }
    }

    @Test fun theWayBackToTheEndNeverTurnsAndArrives() = page {
        show(List(200) { step("row$it") })
        frames(30)
        for (from in listOf(3, 150, 188)) {
            stage.detach()
            stage.list.requestScrollToItem(from)
            frames(5)
            stage.jump()
            val ends = frames(60).map { it.end ?: Float.MAX_VALUE }
            assertTrue(ends.drop(2).zipWithNext().all { (a, b) -> b <= a + 1f }, "from row $from: $ends")
            assertTrue(ends.last() <= 1f)
            assertTrue(stage.following)
        }
    }
    @Test fun aSearchResultIsThereInOneStepAndOneAlreadyInViewMovesNothing() = page {
        val random = Random(2)
        fun notice(i: Int) = ThreadItem.Notice("row$i", ThreadList.STEP_GAP, ThreadRow.Notice(id = "row$i", from = i.toLong(), to = i.toLong(), role = ThreadRole.System, text = "row$i", tone = NoticeTone.entries.first()))
        for (i in 0 until 120) heights["row$i"] = 20 + random.nextInt(400)
        show(List(120) { notice(it) })
        frames(30)
        for (i in listOf(3, 90, 40, 118)) {
            stage.show("row$i")
            val shots = frames(30)
            assertTrue((shots[1].top("row$i") ?: -1) in 0 until HEIGHT - 80, "row$i isn't on screen")
            assertTrue(shots.drop(1).all { it.pixels.contentEquals(shots[1].pixels) }, "the page moves after it showed row$i")
            stage.show("row$i")
            assertTrue(frames(5).all { it.pixels.contentEquals(shots[1].pixels) }, "row$i was in view and moved")
        }
    }
    @Test fun olderMessagesArriveAboveAReaderWithoutMovingThem() = page(hz = 120) {
        show(List(40) { step("row$it") })
        frames(30)
        stage.detach()
        stage.list.requestScrollToItem(0)
        frames(5)
        val place = assertNotNull(frame().top("row3"))
        val older = List(50) { step("older$it").also { row -> heights[row.key] = 20 + it * 7 } }
        stage.cue(ThreadCue.Load)
        show(older + items)
        val tops = frames(60).map { it.top("row3") ?: -999 }
        assertTrue(tops.all { abs(it - place) <= 1 }, "row3 moved from $place: $tops")
    }
    @Test fun aRowThatIsStillGrowingInWhenItsTurnEndsClosesFromTheHeightItHad() {
        for (hz in listOf(60, 120)) for (after in 1..12) page(hz = hz) {
            heights["prompt"] = 200
            show(listOf(step("prompt"), turn(open = true)) + List(12) { step("step$it") })
            frames(hz)
            heights["late"] = 90
            show(items + step("late") + step("reply"))
            val before = frames(after).last()
            show(step("prompt"), turn(open = false), step("reply"))
            val tall = (listOf(before) + frames(hz / 2)).mapNotNull { shot -> shot.rows["late"]?.let { it.last - it.first } }
            assertTrue(tall.zipWithNext().all { (a, b) -> b <= a }, "$after frames in at $hz Hz, the closing row stood $tall")
            comesToRest()
        }
    }
    @Test fun whatStandsUnderThePageChangesHeightInOneMotionAndGetsThere() {
        for (hz in listOf(60, 120)) page(hz = hz) {
            fun List<Shot>.bars() = map { shot -> shot.pixels.count { it == Bar } }
            waiting = false
            show(List(30) { step("s$it") })
            frames(60)
            waiting = true
            val down = frames(hz).bars()
            assertTrue(down.zipWithNext().all { (a, b) -> b <= a }, "$hz fps: $down")
            assertEquals(60, down.last())
            waiting = false
            frames(6)
            waiting = true
            assertEquals(60, frames(hz).bars().last(), "$hz fps: turned round halfway")
            waiting = false
            val up = frames(hz).bars()
            assertTrue(up.zipWithNext().all { (a, b) -> b >= a }, "$hz fps: $up")
            assertEquals(110, up.last())
            comesToRest()
        }
    }

    @Test fun aTurnThatFoldsToLessThanAScreenTakesEveryRowStraightToItsPlace() {
        for (hz in listOf(60, 120)) for (work in listOf(4, 12)) page(hz = hz) {
            heights["prompt"] = 120
            heights["say"] = 60
            heights["reply"] = 140
            val first = List(work) { step("a$it") }
            val second = List(work) { step("b$it") }
            // It fits on the screen at first, as every new conversation does.
            show(step("prompt"), turn(open = true))
            frames(hz / 2)
            show(items + first + step("say") + second + step("reply"))
            frames(hz)
            show(step("prompt"), turn(open = false), step("say"), step("reply"))
            val shots = frames(hz)
            for (key in listOf("say", "reply")) {
                val moves = shots.mapNotNull { it.top(key) }.zipWithNext { a, b -> b - a }.filter { abs(it) > 1 }
                assertTrue(moves.all { it > 0 } || moves.all { it < 0 }, "$work steps at $hz Hz: $key turned back: $moves")
            }
            staysOnScreen(shots, "a fold")
            comesToRest()
        }
    }

    @Test fun aReplyStillArrivingAsItsTurnFoldsDoesNotJumpUp() {
        for (hz in listOf(60, 120)) for (whole in listOf(true, false)) page(hz = hz) {
            heights["prompt"] = 120
            heights["reply"] = 40
            if (whole) { show(step("prompt"), turn(open = true)); frames(20) }
            show(listOf(step("prompt"), turn(open = true)) + List(16) { step("a$it") } + step("reply"))
            frames(hz)
            heights["reply"] = 200
            frames(3)
            show(step("prompt"), turn(open = false), step("reply"))
            val tops = frames(hz).mapNotNull { it.top("reply") }
            val most = 1_500 / hz
            assertTrue(tops.zipWithNext().all { (a, b) -> abs(b - a) <= most }, "$hz Hz: more than $most px in one frame: $tops")
            comesToRest()
        }
    }

    @Test fun withoutMotionEveryChangeIsThereAtOnce() = page {
        stage.motion = false
        heights["prompt"] = 120
        show(step("prompt"), turn(open = true))
        fun settled(what: String) {
            frames(2)
            val shots = frames(6)
            assertTrue(shots.all { it.pixels.contentEquals(shots[0].pixels) }, "$what is still moving")
            assertTrue((shots.last().end ?: 99f) <= 1f, "$what left the end behind")
        }
        settled("the page")
        show(items + List(30) { step("a$it") } + step("reply")); settled("work")
        heights["reply"] = 300; settled("a reply")
        card = true; settled("a question")
        card = false; settled("an answer")
        show(step("prompt"), turn(open = false), step("reply")); settled("a fold")
    }

    private fun reply(text: String, growing: Boolean, key: String = "reply") = ThreadItem.Message(key, ThreadList.STEP_GAP, key, ThreadRole.Assistant, text, growing = growing)
    private fun words(n: Int) = List(n) { "HHHH" }.joinToString(" ")

    @Test fun aLineOfTextIsWholeInEveryFrameOrNotThere() {
        for (hz in listOf(60, 120)) for (words in listOf(2, 9, 40)) page(hz = hz) {
            reading = true
            val turn = listOf(step("prompt"), turn(open = true), step("tool"))
            show(turn)
            comesToRest()
            val shots = ArrayList<Shot>()
            var said = ""
            for (n in 1..12) {
                said += if (n % 5 == 4) "\n\n" else words(words) + " "
                show(turn + reply(said, growing = true))
                shots += frames(hz / 5)
            }
            show(step("prompt"), turn(open = false), reply(said + words(words), growing = false))
            shots += frames(hz)
            show(items + reply(words(30), growing = false, key = "next"))
            shots += frames(hz)
            val line = shots.last().ink.max()
            shots.forEachIndexed { i, shot -> assertTrue(shot.ink.all { abs(it - line) <= 1 }, "$hz Hz, $words words at a time: frame $i cuts through a line of $line px: ${shot.ink}") }
            assertTrue(shots.maxOf { it.ink.size } > 3)
        }
    }

    @Test fun aStepIsGoneBeforeTheEdgeThatClosesOverItReachesItsWords() {
        for (hz in listOf(60, 120)) for (steps in listOf(1, 4, 12)) page(hz = hz) {
            reading = true
            talking = true
            val folded = listOf(turn(open = false), reply(words(30), growing = false))
            val open = listOf(turn(open = true)) + List(steps) { step("step$it") } + folded.last()
            show(open)
            frames(hz)
            val whole = frame().ink.toSet()
            show(folded)
            val shots = frames(hz).toMutableList()
            stage.toggled("turn", true)
            show(open)
            shots += frames(hz)
            shots.forEachIndexed { i, shot -> assertTrue(shot.ink.all { line -> whole.any { abs(it - line) <= 1 } }, "$hz Hz, $steps steps: frame $i cuts through a line: ${shot.ink}, whole ones are $whole") }
        }
    }

    @Test fun wordsDoNotWaitLongForTheirRoom() {
        for (hz in listOf(60, 120)) for (words in listOf(3, 30, 120)) page(hz = hz) {
            reading = true
            show(step("prompt"), turn(open = true))
            comesToRest()
            show(items + reply(words(words) + " ", growing = true))
            val lines = frames(hz).map { it.ink.size }
            val first = lines.indexOfFirst { it > 0 } * 1_000 / hz
            val all = lines.indexOfFirst { it == lines.last() } * 1_000 / hz
            assertTrue(first <= 130, "the first line came after $first ms")
            assertTrue(all <= 400, "the last line came after $all ms")
        }
    }

    @Test fun aLongRowThatArrivesWholeSetsOffGently() {
        for (hz in listOf(60, 120)) for (screens in listOf(0.5f, 0.7f, 1f, 1.3f)) page(hz = hz) {
            show(List(20) { step("a$it") } + step("last"))
            comesToRest()
            heights["reply"] = (HEIGHT * screens).toInt()
            show(items + step("reply"))
            val tops = frames(hz).mapNotNull { it.top("last") }
            val moves = tops.zipWithNext { a, b -> a - b }.filter { it > 0 }
            assertTrue(moves.first() <= moves.max() * 0.6f, "$hz Hz, $screens screens: $moves")
        }
    }

    /** Laying out a large piece of a reply can hold up the frame it lands in: the page sets off gently all the same. */
    @Test fun aLargePieceOfAReplySetsThePageOffGently() {
        for (hz in listOf(60, 120)) for (hitch in listOf(0, 50, 90)) for (apart in listOf(hz / 10, hz * 2 / 5)) page(hz = hz) {
            reading = true
            talking = true
            val work = List(20) { step("a$it") }
            show(work)
            frames(hz)
            val about = "$hz Hz, held up for $hitch ms"
            val all = ArrayList<Shot>()
            fun lands(what: String, before: Int, frames: Int, vararg rows: ThreadItem): Int {
                val from = frame().top("a19")!!
                show(work + rows)
                val shots = listOf(frame(), frame(hitch)) + frames(frames)
                val tops = listOf(from) + shots.map { it.top("a19") ?: return@map -1_000 }.takeWhile { it > -1_000 }
                val moves = tops.zipWithNext { a, b -> a - b }
                assertTrue(moves.all { it >= 0 }, "$about: $what turned back: $moves")
                val faster = (listOf(before) + moves).zipWithNext { a, b -> b - a }
                assertTrue(faster.max() <= 960 / hz, "$about: $what set off at once: $moves")
                assertTrue(moves.max() <= 2_760 / hz, "$about: $what rushed: $moves")
                assertTrue((shots.last().end ?: 99f) <= 1f)
                all += shots
                return moves.last()
            }
            val first = lands("the first piece", 0, apart, step("thought"), reply(words(90) + " ", growing = true))
            lands("the next piece", first, hz * 2 / 5, step("thought"), reply(words(130) + " ", growing = true))
            frames(hz / 2)
            val settled = frame()
            all.forEachIndexed { i, shot -> assertTrue(shot.ink.all { ink -> settled.ink.any { abs(it - ink) <= 1 } }, "$about: frame $i cuts through a line: ${shot.ink}, whole ones are ${settled.ink.toSet()}") }
            assertTrue(frames(10).all { it.pixels.contentEquals(settled.pixels) }, "$about: still moving")
        }
    }
    /** On a page that isn't full yet a step above a reply pushes it down, so the reply waits for it. */
    @Test fun aStepAndAReplyThatArriveTogetherEachStandWhole() {
        for (hz in listOf(60, 120)) for (words in listOf(2, 30, 90)) for (hitch in listOf(0, 50)) page(hz = hz) {
            reading = true
            talking = true
            heights["prompt"] = 60
            show(step("prompt"), turn(open = true))
            frames(hz)
            val before = frame().ink
            show(items + step("thought") + reply(words(words) + " ", growing = true))
            val shots = listOf(frame(hitch)) + frames(hz)
            val whole = shots.last().ink
            shots.forEachIndexed { i, shot -> assertTrue(shot.ink.all { ink -> whole.any { abs(it - ink) <= 1 } }, "$hz Hz, $words words: frame $i cuts through a line: ${shot.ink}, whole ones are ${whole.toSet()}") }
            // The thought is the smaller of the two kinds of line and stands first.
            val step = whole.first { it !in before || whole.count { ink -> ink == it } > before.count { ink -> ink == it } }
            val stands = shots.last().rows.getValue("thought").run { last - first }
            for ((i, shot) in shots.withIndex()) if (shot.ink.drop(before.size).any { it > step + 1 }) assertEquals(stands, shot.rows.getValue("thought").run { last - first }, "$hz Hz, $words words: the reply came before the step above it stood, in frame $i")
            val lines = shots.map { it.ink.size }
            assertTrue(lines.zipWithNext { a, b -> b - a }.max() <= 3, "$hz Hz, $words words: the reply came in one lump: $lines")
            // What stands under the rows makes way for the reply only once its words come.
            val away = shots.indexOfFirst { shot -> (shot.rows["reply"]?.run { last - first } ?: 0) > 40 }
            assertTrue(away < 0 || shots[away].ink.size > before.size + 1 || shots[away + 2].ink.size > before.size + 1, "$hz Hz, $words words: an empty gap opened in frame $away: $lines")
            val first = shots.indexOfFirst { it.ink.size > before.size + 1 } * 1_000 / hz
            if (hitch == 0) assertEquals(before.size + 2, lines.first { it > before.size + 1 }, "$hz Hz, $words words: the first line of the reply comes by itself: $lines")
            val all = lines.indexOfFirst { it == lines.last() } * 1_000 / hz
            assertTrue(all <= 600, "all of the reply was there after $all ms")
            assertTrue(first <= 200, "$hz Hz, $words words, held up for $hitch ms: the reply began after $first ms: $lines")
        }
    }

    @Test fun theLastWordsOfAnAnswerAreThereAsItsTurnEnds() {
        for (hz in listOf(60, 120)) for (more in listOf(4, 12, 24)) page(hz = hz) {
            reading = true
            heights["prompt"] = 120
            val work = List(12) { step("a$it") }
            show(listOf(step("prompt"), turn(open = true)) + work + reply(words(20) + " ", growing = true))
            frames(hz)
            show(step("prompt"), turn(open = false), reply(words(20 + more), growing = false))
            val lines = frames(hz).map { it.ink.size }
            val all = (lines.indexOfFirst { it == lines.last() } + 1) * 1_000 / hz
            assertTrue(all <= if (more > 12) 175 else 125, "$hz Hz: $more more words were there after $all ms: $lines")
        }
    }
    /** A reply as the office sent it once, with the times it came at. */
    private class Recorded(val name: String, val steps: List<Step>) { class Step(val at: Int, val text: String, val saved: Boolean) }
    private val recorded: List<Recorded> by lazy {
        Json.parseToJsonElement(checkNotNull(javaClass.getResource("/thread-replies.json")).readText()).jsonArray.map { reply ->
            var text = ""
            Recorded(reply.jsonObject.getValue("name").jsonPrimitive.content, reply.jsonObject.getValue("steps").jsonArray.map { it.jsonObject }.map { step ->
                text = text.take(step.getValue("keep").jsonPrimitive.int) + step.getValue("add").jsonPrimitive.content
                Recorded.Step(step.getValue("at").jsonPrimitive.int, text, "saved" in step)
            })
        }
    }
    /** What one frame did: how far the page went up, and how much of it under the last words is empty that won't stay so. */
    private class Moved(val ms: Int, val by: Int, val lead: Int, val lines: Int)
    private fun Page.play(reply: Recorded, work: Int): List<Moved> {
        reading = true
        talking = true
        show(listOf(step("prompt"), turn(open = true)) + List(work) { step("a$it") })
        frames(hz)
        val before = items
        fun rest(shot: Shot) = (shot.rows["live"]?.first ?: (HEIGHT - 80)) - shot.lowest
        val out = ArrayList<Pair<Moved, Shot>>()
        val began = frame()
        var last = began
        var next = 0
        var ms = 0.0
        while (ms < reply.steps.last().at + 1_500) {
            while (next < reply.steps.size && reply.steps[next].at <= ms) reply.steps[next++].let { show(before + step("thought") + reply(it.text, growing = !it.saved)) }
            val shot = frame()
            val same = shot.rows.keys.firstOrNull { it in last.rows && it !in Furniture && last.rows.getValue(it).run { this.last - first } > 0 }
            out += Moved(ms.toInt(), same?.let { last.top(it)!! - shot.top(it)!! } ?: 0, rest(shot), shot.ink.size) to shot
            last = shot
            ms += 1_000.0 / hz
        }
        val still = out.last().first.lead
        val stood = rest(began)
        // Until something new can be read, only what opened since then is ahead.
        val begins = out.indexOfFirst { (m, _) -> m.lines > began.ink.size }
        return out.mapIndexed { i, (m, _) -> Moved(m.ms, m.by, m.lead - if (i < begins) stood else still, m.lines) }
    }
    @Test fun aRecordedReplyIsNeverFarBehindTheRoomItGets() {
        for (hz in listOf(60, 120)) for (work in listOf(0, 20)) for (reply in recorded) page(hz = hz) {
            val saw = play(reply, work)
            val worst = saw.maxBy { it.lead }
            val about = "${reply.name} at $hz Hz after $work steps"
            // Two lines at most as it begins, and after that a line and the space around it.
            assertTrue(worst.lead <= 44, "$about: ${worst.lead} px were empty after ${worst.ms} ms")
            val later = saw.filter { it.ms > 250 }.maxBy { it.lead }
            assertTrue(later.lead <= 34, "$about: ${later.lead} px were empty after ${later.ms} ms")
        }
    }
    @Test fun aRecordedReplyKeepsItsPaceAcrossTheBatchesItComesIn() {
        for (hz in listOf(60, 120)) for (reply in recorded) page(hz = hz) {
            val saw = play(reply, 20)
            val about = "${reply.name} at $hz Hz"
            // How fast the page goes, in px a 60th of a second.
            val pace = saw.windowed(hz / 30).map { near -> near.sumOf { it.by } / 2f }
            val arrivals = reply.steps.filter { !it.saved }.map { it.at }
            val before = saw.indexOfFirst { it.ms >= reply.steps.last().at } - hz / 30
            // It sets off once, softly; from there on nothing that arrives may be felt.
            val launched = saw.indexOfFirst { it.ms >= 150 }
            assertTrue(pace.take(launched).zipWithNext { a, b -> abs(b - a) }.max() <= 7f, "$about: it sets off with a jolt: $pace")
            assertTrue(pace.take(before).drop(launched).zipWithNext { a, b -> abs(b - a) }.max() <= 180f / hz, "$about: the pace jumps: $pace")
            for ((i, at) in arrivals.withIndex()) {
                val next = arrivals.getOrNull(i + 1) ?: break
                if (i == 0 || next - at > 300) continue
                val beat = pace.filterIndexed { frame, _ -> saw[frame].ms in at..next }
                assertTrue(beat.max() <= beat.min() * 2.5f + 2, "$about: the batch after $at ms is felt: $beat")
            }
            assertTrue(saw.maxOf { it.by } <= 2_760 / hz, "$about: it rushed")
            assertTrue(saw.all { it.by >= 0 }, "$about: it turned back")
        }
    }
    @Test fun theRestOfARecordedReplyIsThereRightAfterItIsSaved() {
        for (hz in listOf(60, 120)) for (reply in recorded) page(hz = hz) {
            val saw = play(reply, 20)
            val saved = saw.indexOfFirst { it.ms >= reply.steps.last().at }
            // How far down the reply can be read, on a page that doesn't move.
            val read = saw.runningFold(0) { sum, it -> sum + it.by }.drop(1).zip(saw) { sum, it -> sum - it.lead }
            val all = (read.indexOfLast { it < read.last() - 2 } + 1 - saved) * 1_000 / hz
            val rest = read.last() - read[saved - 1]
            assertTrue(all <= if (rest <= 120) 100 else 150, "${reply.name} at $hz Hz: the last $rest px could be read after $all ms")
        }
    }
    /** Rows of a feed as the screen builds them. */
    private fun Page.shows(feed: ThreadFeed) = show(ThreadList.reuse(items, ThreadList.build(ThreadList.Source(feed.state.rows, feed.state.entries.associateBy { it.id }, feed.state.live, feed.state.adopted))))
    private val firstTurn = listOf(ThreadEntry("u1", 1, ThreadRole.User, ThreadKind.Text, "H".repeat(24))) + List(24) { ThreadEntry("a$it", 2L + it, ThreadRole.Assistant, ThreadKind.Text, "H".repeat(24)) }
    private fun row(entry: ThreadEntry) = ThreadRow.Message(entry.id, entry.seq, entry.seq, entry.role, startsTurn = entry.role == ThreadRole.User)
    private fun ran(entry: ThreadEntry, current: Boolean) = ThreadRow.Turn("turn:${entry.id}", entry.seq, entry.seq, entry.id, current, if (current) "Working" else "Worked for 9s", steps = 0, failed = 0)
    private fun ThreadFeed.page(entries: List<ThreadEntry>, live: ThreadLive, current: Boolean) = receive(ServerMsg.ThreadSnapshot("w", "push", null, "s1", entries, false, null, ThreadPresentation(ThreadPresentation.VERSION, entries.flatMap { if (it.role == ThreadRole.User) listOf(row(it), ran(it, current && it.id != "u1")) else listOf(row(it)) }), push = true, live = live))
    private fun live(rev: Long, after: String, prompt: ThreadLive.Prompt? = null, landed: Map<String, String> = emptyMap()) = ThreadLive(rev, 0, ThreadLive.Status.Idle, after = after, prompt = prompt, landed = landed)

    private fun Page.rests() { frames(hz); val still = frame(); assertTrue(still.end == 0f && frames(10).all { it.pixels.contentEquals(still.pixels) }, "the page isn't at rest at its end") }
    @Test fun aSecondPromptComesUnderAFullPageAtOnceAndLandsWhereItStands() {
        for (hz in listOf(60, 120)) for (after in listOf(1, hz / 20, hz / 2)) page(hz = hz) {
            reading = true
            val feed = ThreadFeed("w")
            feed.page(firstTurn, live(1, "a23"), current = false)
            shows(feed)
            rests()
            val about = "$hz Hz, landed after $after frames"
            val prompt = ThreadLive.Prompt("prompt:w:9", "H".repeat(24), 9)
            feed.receive(ServerMsg.ThreadLiveUpdate("w", "s1", live(2, "a23", prompt)))
            shows(feed)
            val sent = frames(after)
            val asked = ThreadEntry("u2", 40, ThreadRole.User, ThreadKind.Text, prompt.text)
            feed.page(firstTurn + asked, live(3, "u2", landed = mapOf(prompt.id to "u2")), current = true)
            shows(feed)
            val shots = sent + frames(hz)
            assertTrue(shots.drop(1).all { prompt.id in it.rows && "turn:${prompt.id}" in it.rows }, "$about: its rows left the page")
            assertTrue(shots.none { "u2" in it.rows || "turn:u2" in it.rows }, "$about: a second bubble")
            val lines = shots.map { it.ink.size }
            assertTrue(shots.indexOfFirst { it.rows[prompt.id]?.run { last - first > 24 } == true } * 1_000 / hz <= 150, "$about: it came late")
            // Only following moves it: the page goes up, and what stands on it never comes down.
            val tops = shots.mapNotNull { it.top("a23") }
            assertTrue(tops.zipWithNext().all { (a, b) -> b <= a }, "$about: the page turned back: $tops")
            val still = shots.last()
            assertTrue(frames(10).all { it.pixels.contentEquals(still.pixels) }, "$about: still moving")
            assertEquals(lines.last(), lines.drop(shots.indexOfFirst { it.top("a23") == tops.last() } + hz / 6).min(), "$about: a line blinked: $lines")
        }
    }
    @Test fun landingChangesNothingOnAPageAtRest() = page {
        val feed = ThreadFeed("w")
        feed.page(firstTurn, live(1, "a23"), current = false)
        val prompt = ThreadLive.Prompt("prompt:w:9", "H".repeat(24), 9)
        feed.receive(ServerMsg.ThreadLiveUpdate("w", "s1", live(2, "a23", prompt)))
        shows(feed)
        rests()
        val before = frame()
        feed.page(firstTurn + ThreadEntry("u2", 40, ThreadRole.User, ThreadKind.Text, prompt.text), live(3, "u2", landed = mapOf(prompt.id to "u2")), current = true)
        shows(feed)
        assertTrue(frames(60).all { it.pixels.contentEquals(before.pixels) }, "landing moved or redrew something")
    }
    @Test fun aPromptDroidNeverTookGoesAndLeavesThePageAsItWas() {
        for (hz in listOf(60, 120)) page(hz = hz) {
            val feed = ThreadFeed("w")
            feed.page(firstTurn, live(1, "a23"), current = false)
            shows(feed)
            rests()
            val before = frame()
            feed.receive(ServerMsg.ThreadLiveUpdate("w", "s1", live(2, "a23", ThreadLive.Prompt("prompt:w:9", "H".repeat(24), 9))))
            shows(feed)
            frames(hz)
            feed.receive(ServerMsg.ThreadLiveUpdate("w", "s1", live(3, "a23")))
            shows(feed)
            val tops = frames(hz).mapNotNull { it.top("a23") }
            assertTrue(tops.zipWithNext().all { (a, b) -> b >= a }, "$hz Hz: $tops")
            rests()
            assertTrue(frame().pixels.contentEquals(before.pixels), "$hz Hz: something of it stayed")
        }
    }

    /** Sending empties the message box, and the keyboard may close: the page gets that room before the message is there. */
    @Test fun theRoomASentMessageLeavesInItsBoxIsKeptForIt() {
        for (hz in listOf(60, 120)) for (room in listOf(22, 66, 110)) for (closes in listOf(1, hz / 5)) for (wait in listOf(0, hz / 10, hz / 2, hz)) page(hz = hz) {
            val about = "$hz Hz, $room px over $closes frames, the message after $wait"
            bar = room
            show(List(30) { step("s$it") })
            comesToRest()
            val before = frame().top("s29")!!
            stage.sent(); stage.jump()
            val shots = ArrayList<Shot>()
            for (i in 1..closes) { bar = room - room * i / closes; shots += frame() }
            shots += frames(wait)
            assertTrue(shots.all { it.top("s29") == before }, "$about: the page didn't hold still: ${shots.map { it.top("s29")!! - before }}")
            heights["ask"] = 90
            show(items + step("ask") + step("turn2"))
            shots += frames(hz * 2)
            val tops = shots.map { it.top("s29")!! }
            assertTrue(tops.zipWithNext().all { (a, b) -> b <= a }, "$about: the page came down: ${tops.map { it - before }}")
            // The rows and their gaps, less the room there was.
            assertEquals(before - (90 + 24 + 2 * ThreadList.STEP_GAP - room), tops.last(), about)
            staysOnScreen(shots, about)
            comesToRest()
        }
    }
    @Test fun roomThatNothingFillsIsGivenBackAfterAMomentInOneMotion() {
        for (hz in listOf(60, 120)) for (filled in listOf(0, 60)) page(hz = hz) {
            val about = "$hz Hz, $filled px filled"
            bar = 300
            show(List(30) { step("s$it") })
            comesToRest()
            val before = frame().top("s29")!!
            stage.sent(); stage.jump()
            bar = 0
            val shots = frames(hz / 5).toMutableList()
            if (filled > 0) { heights["ask"] = filled - ThreadList.STEP_GAP; show(items + step("ask")) }
            shots += frames(hz * 6 / 5)
            assertTrue(shots.all { it.top("s29") == before }, "$about: ${shots.map { it.top("s29")!! - before }}")
            val down = frames(hz).map { it.top("s29")!! }
            assertTrue(down.zipWithNext().all { (a, b) -> b >= a }, "$about: $down")
            assertTrue(down.zipWithNext { a, b -> b - a }.max() <= 2_760 / hz, "$about: it dropped: $down")
            assertEquals(before + 300 - filled, down.last(), about)
            comesToRest()
        }
    }
    @Test fun aReaderWhoMovesAwayWhileTheRoomIsKeptIsNotHeld() = page {
        bar = 110
        show(List(60) { step("s$it") })
        comesToRest()
        stage.sent(); stage.jump()
        bar = 0
        frames(5)
        stage.detach()
        stage.list.requestScrollToItem(20)
        frames(40)
        val still = frame()
        assertEquals(Bottom, still.pixels.indexOf(Bar2), "the page doesn't reach the message box")
        assertTrue(frames(10).all { it.pixels.contentEquals(still.pixels) })
        assertTrue(still.pixels.slice(Bottom - 60 until Bottom).any { it == Ink }, "room stayed under a page that goes on")
    }
    @Test fun withoutMotionNoRoomIsKept() = page {
        stage.motion = false
        bar = 110
        show(List(30) { step("s$it") })
        comesToRest()
        val before = frame().top("s29")!!
        stage.sent(); stage.jump()
        bar = 0
        frames(2)
        assertTrue(frames(20).all { it.top("s29") == before + 110 })
    }
    private companion object {
        val Furniture = setOf(ThreadStage.HEAD, "newer", "live", "team", "end")
        const val WIDTH = 400
        const val HEIGHT = 640
        const val Ink = -1
        const val Card = -16776961
        const val Bar = -256
        /** Where the message box begins when it is empty, and its color. */
        const val Bottom = HEIGHT - 80
        const val Bar2 = -65536
    }
}
