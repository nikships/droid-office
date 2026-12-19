package ai.factory.droidoffice.core
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
/** Mirrors the context meter cases in `tests/thread-telemetry.test.ts`. */
class ContextMeterTest {
    @Test
    fun countsReadCompactly() {
        val cases = listOf(
            0L to "0", 850L to "850", 950L to "950", 999L to "999", 1000L to "1k", 1500L to "1.5k", 12_300L to "12.3k", 20_000L to "20k",
            20_125L to "20.1k", 20_500L to "20.5k", 99_949L to "99.9k", 99_950L to "100k", 200_000L to "200k", 841_059L to "841k",
            999_499L to "999k", 999_500L to "1M", 1_200_000L to "1.2M", 4_519_251L to "4.5M", 2_500_000_000L to "2.5B", -12_300L to "-12.3k",
            // Ties round as JavaScript's toFixed does, on the double's exact value (outputs of src/shared/compact-count.ts under Node).
            1050L to "1.1k", 1150L to "1.1k", 1250L to "1.3k", 1950L to "1.9k", 2050L to "2k", 10_050L to "10.1k", 1_150_000L to "1.1M",
            1_150_000_000L to "1.1B", -1150L to "-1.1k",
        )
        for ((n, text) in cases) assertEquals(text, compactCount(n), n.toString())
        assertEquals("Context: ~20.1k / 872k tokens", ThreadLive(rev = 1, at = 0, status = ThreadLive.Status.Idle, working = "idle", context = ThreadLive.ContextUsage(20_125, 872_000)).contextLabel())
    }
    @Test
    fun tokensOverTheirLimitTellRoomAndTone() {
        fun tokens(used: Long) = ContextMeter.of(WorkerContext(used = used, limit = 200_000), null, 50)
        assertEquals(
            ContextMeter(
                percent = 42, text = "84.2k / 200k", brief = "84.2k", label = "Context 84.2k of 200k tokens", detail = "84.2k of 200k tokens (42%)",
                room = "15.8k until the long-context zone", tone = ContextMeter.Tone.Calm, past = false,
            ),
            tokens(84_200),
        )
        assertEquals("Past the long-context zone · 100k until full" to ContextMeter.Tone.Zone, tokens(100_000)?.let { it.room to it.tone })
        assertEquals("Past the long-context zone · 12k until full" to ContextMeter.Tone.Full, tokens(188_000)?.let { it.room to it.tone })
        assertEquals(100 to "Past the long-context zone · 0 until full", tokens(250_000)?.let { it.percent to it.room })
        val off = ContextMeter.of(WorkerContext(used = 150_000, limit = 200_000), null, 0)
        assertEquals(Triple(ContextMeter.Tone.Calm, false, "50k until full"), off?.let { Triple(it.tone, it.past, it.room) })
        assertEquals(ContextMeter.Tone.Full, ContextMeter.of(WorkerContext(used = 180_000, limit = 200_000), null, 0)?.tone)
    }
    @Test
    fun footerShareAloneAndInvalidShares() {
        assertEquals(
            ContextMeter(percent = 42, text = "42%", brief = "42%", label = "Context 42% used", detail = "42% used", room = "8% until the long-context zone", tone = ContextMeter.Tone.Calm, past = false),
            ContextMeter.of(null, 42, 50),
        )
        val past = ContextMeter.of(null, 80, 75)
        assertEquals("Past the long-context zone · 20% until full" to ContextMeter.Tone.Zone, past?.let { it.room to it.tone })
        for (percent in listOf(null, -1, 101)) assertNull(ContextMeter.of(null, percent, 50), percent.toString())
        assertNull(ContextMeter.of(WorkerContext(), null, 50), "a context without a token count is no reading")
    }
    @Test
    fun localSessionsMeasureAgainstCompaction() {
        fun local(used: Long) = ContextMeter.of(WorkerContext(used = used, limit = 250_000, compacts = true, window = 872_000), null, 50)
        assertEquals(
            ContextMeter(
                percent = 68, text = "170k / 250k", brief = "170k", label = "Context 170k of 250k tokens", detail = "170k of 250k tokens (68%)",
                room = "Past the long-context zone · 80k until Droid compacts", window = "Model window 872k", tone = ContextMeter.Tone.Zone, past = true,
            ),
            local(170_000),
        )
        assertEquals("14k until the long-context zone" to ContextMeter.Tone.Calm, local(111_000)?.let { it.room to it.tone })
        val compacting = ContextMeter.of(WorkerContext(used = 111_000, limit = 250_000, compacts = true), null, 0)
        assertEquals("139k until Droid compacts", compacting?.room, "a local limit is where Droid compacts")
        assertNull(compacting?.window, "no window line unless the model declares a different one")
    }
    @Test
    fun aShareThatDisagreesWithDroidsFooterYieldsToIt() {
        fun checked(footer: Int) = ContextMeter.of(WorkerContext(used = 111_000, limit = 250_000, compacts = true), footer, 50)
        assertEquals("111k / 250k", checked(47)?.text, "a share within 3 points of Droid’s footer stands")
        val off = checked(60)
        assertEquals(listOf<Any?>("111k · 60%", 60, "Context 111k tokens, 60% used", "Past the long-context zone · 40% until full", ContextMeter.Tone.Zone), listOf(off?.text, off?.percent, off?.label, off?.room, off?.tone))
        assertEquals(
            ContextMeter(percent = null, text = "111k", brief = "111k", label = "Context 111k tokens", detail = "111k tokens", room = "Droid doesn’t compact this session at a set size, and its model declares no window.", tone = ContextMeter.Tone.Calm, past = false),
            ContextMeter.of(WorkerContext(used = 111_000), null, 50),
            "a session with no limit shows its tokens alone, with no share, zone or full tone",
        )
    }
    @Test
    fun shellsAndSleepingWorkersShowNoReading() {
        val context = WorkerContext(used = 84_200, limit = 200_000)
        assertEquals("84.2k / 200k", ContextMeter.ofWorker(WorkerInfo(id = "w", status = "working", context = context), 50)?.text)
        assertEquals("42%", ContextMeter.ofWorker(WorkerInfo(id = "w", status = "idle", contextPercent = 42), 50)?.text)
        assertNull(ContextMeter.ofWorker(WorkerInfo(id = "s", kind = "shell", context = context), 50), "a shell")
        for (status in listOf("exited", "offline")) assertNull(ContextMeter.ofWorker(WorkerInfo(id = "w", status = status, context = context), 50), status)
    }
    @Test
    fun theLiveLinePrefersTheWorkersOwnReading() {
        val live = ThreadLive(rev = 1, at = 0, status = ThreadLive.Status.Pondering, working = "working", context = ThreadLive.ContextUsage(20_125, 872_000), contextPercent = 5)
        assertEquals("Context: ~170k / 250k tokens", liveContextLabel(WorkerInfo(id = "w", context = WorkerContext(used = 170_000, limit = 250_000, compacts = true)), live))
        assertEquals("Context: ~111k tokens", liveContextLabel(WorkerInfo(id = "w", context = WorkerContext(used = 111_000)), live), "a limit is optional")
        assertEquals("Context: 42%", liveContextLabel(WorkerInfo(id = "w", contextPercent = 42), live))
        assertEquals("Context: ~20.1k / 872k tokens", liveContextLabel(WorkerInfo(id = "w"), live), "an office that sends no worker reading keeps the Thread's")
        assertEquals("Context: 5%", liveContextLabel(WorkerInfo(id = "w"), live.copy(context = null)))
        assertNull(liveContextLabel(WorkerInfo(id = "w"), null))
        assertNull(contextLabel(null, 101))
    }
}
