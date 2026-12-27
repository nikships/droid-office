package ai.factory.droidoffice.core
import kotlin.test.*

class ThreadRevealTest {
    private fun plain(blocks: List<Markdown.Block>) = blocks.joinToString("\n") { b -> when (b) {
        is Markdown.Block.Paragraph -> b.spans.joinToString("") { it.text }
        is Markdown.Block.Heading -> b.spans.joinToString("") { it.text }
        is Markdown.Block.Item -> b.spans.joinToString("") { it.text }
        is Markdown.Block.Code -> b.text
        else -> b.toString()
    } }
    private fun shown(source: String) = plain(MarkdownStream().parse(source))

    @Test fun finishedBlocksStayTheSameObjectsWhileTheEndGrows() {
        val stream = MarkdownStream()
        val first = stream.parse("# Notes\n\nOne paragraph.\n\nSecond par")
        val next = stream.parse("# Notes\n\nOne paragraph.\n\nSecond paragraph grows\n\nThird")
        assertSame(first[0], next[0]); assertSame(first[1], next[1])
        assertEquals("Notes\nOne paragraph.\nSecond paragraph grows\nThird", plain(next))
        assertEquals(next, Markdown.parse("# Notes\n\nOne paragraph.\n\nSecond paragraph grows\n\nThird"))
    }
    @Test fun aRewrittenBeginningIsReadAgain() {
        val stream = MarkdownStream()
        stream.parse("One.\n\nTwo.\n\nThree")
        assertEquals(Markdown.parse("Uno.\n\nTwo.\n\nThree four"), stream.parse("Uno.\n\nTwo.\n\nThree four", complete = true))
    }
    @Test fun blankLinesInsideAFenceDoNotEndIt() {
        val stream = MarkdownStream()
        stream.parse("Run:\n\n```sh\nnpm ci\n\nnpm")
        assertEquals(listOf("Run:", "npm ci\n\nnpm test"), stream.parse("Run:\n\n```sh\nnpm ci\n\nnpm test\n```", complete = true).map { plain(listOf(it)) })
    }
    @Test fun unfinishedMarkdownNeverShowsItsPunctuation() {
        assertEquals("It is bold", shown("It is **bold"))
        assertEquals("Run npm", shown("Run `npm"))
        assertEquals("See", shown("See [the docs](https://exa").trim())
        assertEquals("Intro", shown("Intro\n\n-"))
        assertEquals("Intro", shown("Intro\n\n```"))
        assertEquals("Intro", shown("Intro\n\n| Name | Val"))
        assertEquals(4, (MarkdownStream().parse("| A | B |\n| - | - |\n| 1 | 2 |\n| 1 | 2 |\n| 1 | 2 |\n| 1 | 2 |\n| 3 |").single() as Markdown.Block.Table).rows.size)
        // An escaped pipe belongs to its cell, so it neither ends a row nor starts another cell.
        for (cut in listOf("| 3 | `ls \\|", "| 3 \\| 4 |")) assertEquals(4, (MarkdownStream().parse("| A | B |\n| - | - |\n| 1 | 2 |\n| 1 | 2 |\n| 1 | 2 |\n| 1 | 2 |\n$cut").single() as Markdown.Block.Table).rows.size, cut)
        assertEquals(5, (MarkdownStream().parse("| A | B |\n| - | - |\n| 1 | 2 |\n| 1 | 2 |\n| 1 | 2 |\n| 1 | 2 |\n| 3 | `ls \\| wc` |").single() as Markdown.Block.Table).rows.size)
        assertEquals("", shown("#"))
    }
    @Test fun aTableShowsOnceItsColumnsCanBeSized() {
        fun known(rows: Int) = "Two ways:\n\n| Way | Cost |\n| - | - |\n" + List(rows) { "| Way $it | Low |\n" }.joinToString("")
        fun rows(source: String, complete: Boolean = false) = (MarkdownStream().parse(source, complete).last() as? Markdown.Block.Table)?.rows?.size
        assertNull(rows(known(3)), "a wider row can still follow")
        assertEquals(4, rows(known(4)))
        assertEquals(2, rows(known(2) + "\n"), "it has ended")
        assertEquals(2, rows(known(2), complete = true))
    }
    @Test fun everyPrefixOfAReplyReadsAsAGrowingDocument() {
        val reply = "# Plan\n\nThe *first* step is `npm ci`, then **build it** all.\n\n- one\n- two with [a link](https://a.b)\n  - deep\n\n| K | V |\n| - | - |\n| a | b |\n\n```ts\nconst a = 1;\n\nrun(a);\n```\n\nDone."
        val stream = MarkdownStream()
        for (end in 1..reply.length) for (mark in listOf("**", "`", "](", "|", "```")) assertFalse(mark in plain(stream.parse(reply.take(end)).filterNot { it is Markdown.Block.Table }), "$mark after $end characters")
        assertEquals(Markdown.parse(reply), stream.parse(reply, complete = true))
    }

    private fun reveal(source: String, complete: Boolean = true, within: Int = 100) = ThreadReveal().apply { set(Markdown.parse(source), complete, within) }
    @Test fun wordsAppearWholeAndInOrderAndTheBacklogIsSpreadOverTheTimeGiven() {
        val source = "The quick brown fox jumps over the lazy dog"
        val r = reveal(source)
        val seen = ArrayList<String>()
        while (!r.settled) { r.advance(8.0); seen += plain(r.visible).trim() }
        assertTrue(seen.size in 12..14, "took ${seen.size} frames of 8 ms")
        assertTrue(seen.distinct().size >= 8)
        val words = source.split(' ')
        for (s in seen.filter { it.isNotEmpty() }) assertEquals(words.take(s.split(' ').size).joinToString(" "), s)
        assertEquals(source, seen.last())
    }
    @Test fun aLastWordThatMayBeCutShortWaits() {
        val r = reveal("The quick bro", complete = false); r.skip()
        assertEquals("The quick", plain(r.visible).trim())
        r.set(Markdown.parse("The quick brown fox"), complete = true); r.skip()
        assertEquals("The quick brown fox", plain(r.visible))
    }
    @Test fun moreTextNeverTakesBackWhatIsShown() {
        val r = reveal("One two three. Four five", complete = false)
        repeat(6) { r.advance(8.0) }
        val before = plain(r.visible).trim()
        r.set(Markdown.parse("One two three. Four five six seven eight"), complete = false)
        assertTrue(plain(r.visible).startsWith(before))
    }
    @Test fun aReplyThatLandsWithOtherMarksTakesNoWordBack() {
        val table = "| Key | Value |\n| - | - |\n| one | two |"
        for ((pending, saved) in listOf(
            "One two three" to "\"One\" -- (two), [three]. Four five six",
            "One two.\n\n$table\n\nThen done" to "«One» … \"two\".\n\n$table\n\nThen \"done\", and more of it",
            "Run this:\n\n```sh\nls -la\n```\n\nIt lists" to "(Run \"this\"):\n\n```sh\nls -la\n```\n\nIt lists every file",
        )) {
            val r = ThreadReveal()
            r.set(Markdown.parse(pending)); r.skip()
            fun words() = r.visible.joinToString(" ") { it.toString() }.let { text -> Regex("(?<=text=)[^,)]+").findAll(text).joinToString("") { it.value } }.filter(Char::isLetterOrDigit)
            val before = words()
            r.set(Markdown.parse(saved), complete = true, within = ThreadReveal.DRAIN_MS)
            assertTrue(words().startsWith(before), "'$before' became '${words()}'")
            assertFalse(r.settled)
        }
    }
    @Test fun aTableThatLandsWithMoreWordsKeepsItsRows() {
        val r = ThreadReveal()
        r.set(Markdown.parse("Gaps:\n\n| Gap | Where |\n| --- | --- |\n| Busy | src |\n| Ended | src |\n\n"))
        r.skip()
        val saved = Markdown.parse("Gaps:\n\n| Gap | Where |\n| --- | --- |\n| Busy falls back to thinking | src/server/thread-live.ts |\n| Ended has no time | src/server/worker-thread.ts |\n| Compose shows a label | Android |\n\nThat is all of it.")
        r.set(saved, complete = true, within = ThreadReveal.DRAIN_MS)
        assertEquals(2, (r.visible.last() as Markdown.Block.Table).rows.size)
        assertFalse(r.settled)
    }
    @Test fun finishedBlocksAreHandedOnUntouched() {
        val blocks = Markdown.parse("One.\n\nTwo words here")
        val r = ThreadReveal(); r.set(blocks, complete = true, within = 100)
        repeat(8) { r.advance(8.0) }
        assertSame(blocks[0], r.visible[0]); assertNotEquals(blocks[1], r.visible[1])
        assertFalse(r.advance(0.0), "nothing new, nothing to draw")
    }
}
class ThreadFollowTest {
    private fun ThreadFollow.run(): List<Float> = buildList { while (!resting) { add(step(1_000 / 120.0)); if (size > 1_000) fail("never rests") } }
    @Test fun theEndIsApproachedWithoutOvershootOrTurningBack() {
        val follow = ThreadFollow(); follow.grew(200f)
        val gaps = follow.run()
        assertTrue(gaps.zipWithNext().all { (a, b) -> b <= a } && gaps.all { it in 0f..200f })
        assertTrue(gaps.size in 30..80, "${gaps.size} frames")
    }
    @Test fun moreContentRetargetsTheSameMotion() {
        val follow = ThreadFollow(); follow.grew(100f)
        repeat(12) { follow.step(8.0) }
        val gap = follow.gap; val step = gap - follow.step(8.0)
        val before = follow.gap; follow.grew(40f)
        assertEquals(before + 40f, follow.gap, 0.01f)
        assertTrue(follow.gap - follow.step(8.0) >= step * 0.8f, "it does not start over from rest")
    }
    @Test fun aReplyKeepsItsPaceThroughThePiecesItComesIn() {
        val follow = ThreadFollow()
        val speeds = ArrayList<Float>()
        for (frame in 0 until 60) {
            if (frame % 15 == 0) follow.grew(100f)
            val before = follow.gap
            speeds += before - follow.flow(1_000 / 60.0)
        }
        val steady = speeds.drop(30)
        assertTrue(steady.max() <= steady.min() * 1.6f, "$steady")
        repeat(120) { follow.flow(1_000 / 60.0) }
        assertTrue(follow.resting)
    }
    @Test fun aReplyThatWaitsTakesTheRoomOfItsFirstLineAlone() {
        val follow = ThreadFollow(); follow.grew(300f)
        repeat(60) { follow.first(1_000 / 60.0, 34f - (300f - follow.gap)) }
        assertEquals(266f, follow.gap, 0.6f)
        repeat(3) { follow.flow(1_000 / 60.0, first = 0f) }
        assertTrue(follow.gap < 266f)
    }    @Test fun contentThatShrinksClosesUpTheSameWay() {
        val follow = ThreadFollow(); follow.grew(30f); follow.grew(-80f)
        assertEquals(-50f, follow.gap)
        val gaps = follow.run()
        assertTrue(gaps.zipWithNext().all { (a, b) -> b >= a } && gaps.all { it in -50f..0f })
    }
    @Test fun aReaderRejoinsTheEndByReturningToItNotByLeavingItALittle() {
        assertTrue(ThreadScroll.rejoins(fromEnd = 20f, back = false)); assertFalse(ThreadScroll.rejoins(fromEnd = 20f, back = true)); assertTrue(ThreadScroll.rejoins(fromEnd = 0f, back = true)); assertFalse(ThreadScroll.rejoins(fromEnd = 60f, back = false))
    }
    @Test fun jumpIsOfferedOnlyToAReaderWhoLeftTheEnd() {
        assertFalse(ThreadScroll.showJump(following = true, fromEnd = 900f)); assertFalse(ThreadScroll.showJump(following = false, fromEnd = 20f)); assertTrue(ThreadScroll.showJump(following = false, fromEnd = 900f))
    }
    @Test fun anOpenedRowShowsAsMuchAsFitsWithoutLosingItsFirstLine() {
        assertEquals(0f, ThreadScroll.reveal(100f, 300f, 800f)); assertEquals(100f, ThreadScroll.reveal(700f, 900f, 800f)); assertEquals(700f, ThreadScroll.reveal(700f, 2_900f, 800f))
    }
}
