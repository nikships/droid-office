package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import androidx.compose.runtime.*
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.unit.Density
import java.util.ArrayDeque
import kotlin.coroutines.CoroutineContext
import kotlin.random.Random
import kotlin.test.*
import kotlinx.coroutines.*

/** The words of the live line, frame by frame at 60 a second. */
class LiveWordsTest {
    private class Queue : CoroutineDispatcher() {
        private val tasks = ArrayDeque<Runnable>()
        override fun dispatch(context: CoroutineContext, block: Runnable) { synchronized(tasks) { tasks.addLast(block) } }
        fun run() { while (true) (synchronized(tasks) { tasks.pollFirst() } ?: return).run() }
    }
    private class Seen(val telling: LiveTelling, val label: Float, val said: Float)
    private inner class Line {
        val words = LiveWords()
        var telling by mutableStateOf(LiveTelling())
        var atOnce by mutableStateOf(false)
        private val queue = Queue()
        private val scene = ImageComposeScene(10, 10, Density(1f), queue) { words.follow(telling, atOnce, motion = true) }
        private var time = 0L
        fun frames(n: Int) = List(n) { time += 16_666_667L; queue.run(); scene.render(time).close(); queue.run(); Seen(words.shown, words.ink.value, words.ink.value * words.saidInk.value) }
        fun close() = scene.close()
    }
    private fun line(block: Line.() -> Unit) { val line = Line(); try { line.block() } finally { line.close() } }

    @Test fun aThoughtThatMovesOnQuicklyIsNeverBlankForLong() = line {
        val random = Random(3)
        telling = LiveTelling("Thinking", "Sentence number 0 of the thought")
        frames(30)
        var blank = 0
        for (i in 1..60) {
            telling = LiveTelling("Thinking", if (i % 7 == 0) "" else "Number $i of the sentences")
            for (seen in frames(1 + random.nextInt(20))) { blank = if (seen.said < 0.1f || seen.telling.said.isEmpty()) blank + 1 else 0; assertTrue(blank <= 4, "blank for $blank frames after sentence $i") }
        }
        frames(120)
        assertEquals(telling.said, words.shown.said)
    }
    /** Whenever a thought ends, also halfway through a change of its sentence: its words only leave. */
    @Test fun aThoughtThatEndsTakesItsWordsWithItForGood() {
        for (first in listOf(3, 20, 120)) for (after in 0..24) line {
            telling = LiveTelling("Thinking", "I'm going to set up", "p1")
            frames(first)
            telling = LiveTelling("Thinking", "I'll keep a short line for each", "p1")
            val before = frames(after + 1).last()
            telling = LiveTelling()
            val seen = listOf(before) + frames(40)
            val about = "ended $after frames into the next sentence, $first after the first"
            val labels = seen.map { if (it.telling.label.isEmpty()) 0f else it.label }
            val said = seen.map { if (it.telling.said.isEmpty()) 0f else it.said }
            for ((what, ink) in listOf("the label" to labels, "the sentence" to said)) {
                assertTrue(ink.drop(1).zipWithNext().all { (a, b) -> b <= a }, "$about: $what came back: $ink")
                assertTrue(ink.drop(8).all { it == 0f }, "$about: $what stayed: $ink")
            }
        }
    }
    @Test fun aSentenceStaysLongEnoughToBeReadWhileItsThoughtGoesOn() = line {
        telling = LiveTelling("Thinking", "Opening number 0 of the thought", "p1")
        val seen = frames(30).toMutableList()
        for (i in 1..40) { telling = LiveTelling("Thinking", "$i is the number of this opening", "p1"); seen += frames(18) }
        val readable = seen.filter { it.said == 1f }.groupingBy { it.telling.said }.eachCount().toList().dropLast(1)
        assertTrue(readable.size >= 5, "$readable")
        for ((said, frames) in readable) assertTrue(frames >= 95, "\"$said\" could be read for $frames frames")
        frames(120)
        assertEquals(telling, words.shown)
    }
    @Test fun aSentenceLeavesWithItsThoughtAlsoWhereTheLabelStays() = line {
        telling = LiveTelling("Thinking", "What the first one is about", "p1")
        frames(20)
        telling = LiveTelling("Thinking")
        val seen = frames(20)
        assertTrue(seen.drop(7).all { it.telling.said.isEmpty() }, "${seen.map { it.said }}")
        assertTrue(seen.all { it.label == 1f && it.telling.label == "Thinking" })
        telling = LiveTelling("Thinking", "What the first one is about", "p2")
        assertEquals("p2", frames(20).last().telling.thought)
    }
    @Test fun wordsGoInTheFrameAReplyBegins() = line {
        telling = LiveTelling("Thinking", "What it thinks about")
        frames(40)
        telling = LiveTelling(); atOnce = true
        assertTrue(frames(10).all { it.telling == LiveTelling() })
        telling = LiveTelling("Running the tests"); atOnce = false
        val back = frames(20)
        assertEquals("Running the tests", back.last().telling.label)
        assertEquals(1f, back.last().label)
    }
    @Test fun aReplySilencesTheLineFromItsFirstWordsUntilThereIsSomethingElseToSay() {
        fun phase(kind: ThreadLive.PhaseKind, label: String) = ThreadLiveLine(kind, label)
        val working = phase(ThreadLive.PhaseKind.Working, "Working")
        val reply = phase(ThreadLive.PhaseKind.Reply, "Writing reply")
        var line by mutableStateOf<ThreadLiveLine?>(phase(ThreadLive.PhaseKind.Thinking, "Thinking"))
        var texts by mutableStateOf(emptyList<Boolean>())
        var silence = LiveSilence.None
        val queue = Queue()
        val scene = ImageComposeScene(10, 10, Density(1f), queue) { silence = liveSilence(line, texts, stands = false) }
        var time = 0L
        fun frames(n: Int) = List(n) { time += 16_666_667L; queue.run(); scene.render(time).close(); queue.run(); silence }
        try {
            assertEquals(LiveSilence.None, frames(3).last())
            line = reply; texts = listOf(false)
            assertTrue(frames(6).all { it == LiveSilence.Coming }, "no label comes up for the moment before the first words")
            texts = listOf(true)
            assertTrue(frames(6).all { it == LiveSilence.Spoken })
            line = working; texts = emptyList()
            assertTrue(frames(30).all { it == LiveSilence.Spoken }, "the reply still says it all")
            line = null
            assertTrue(frames(30).all { it == LiveSilence.Spoken })
            line = phase(ThreadLive.PhaseKind.Tool, "Reading a.ts")
            assertEquals(LiveSilence.None, frames(3).last())
        } finally { scene.close() }
    }
    @Test fun aWordInBetweenSilencesTheLineAsAnAnswerDoes() {
        val working = ThreadLiveLine(ThreadLive.PhaseKind.Working, "Working")
        var line by mutableStateOf(ThreadLiveLine(ThreadLive.PhaseKind.Thinking, "Thinking", "I'm going to set up", "p1"))
        var texts by mutableStateOf(emptyList<Boolean>())
        var stands by mutableStateOf(false)
        var silence = LiveSilence.None
        val queue = Queue()
        val scene = ImageComposeScene(10, 10, Density(1f), queue) { silence = liveSilence(line, texts, stands) }
        var time = 0L
        fun frame(): LiveSilence { time += 16_666_667L; queue.run(); scene.render(time).close(); queue.run(); return silence }
        try {
            repeat(3) { assertEquals(LiveSilence.None, frame()) }
            line = working; texts = listOf(true)
            assertEquals(LiveSilence.Spoken, frame(), "the finished thought is told beside the words that followed it")
            line = ThreadLiveLine(ThreadLive.PhaseKind.Tool, "Reading a.ts"); texts = emptyList()
            assertEquals(LiveSilence.None, frame())
            line = working; stands = true
            assertEquals(LiveSilence.Spoken, frame(), "saved words silence it too")
        } finally { scene.close() }
    }
}
