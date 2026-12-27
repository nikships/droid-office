package ai.factory.droidoffice.core
import org.junit.Assert.assertEquals
import org.junit.Test
class ThreadLiveTest {
    @Test
    fun readsWhatTheTurnHasWrittenAndWhatItIsDoing() {
        val json = """{"rev":4,"at":1000,"status":"pondering","after":"e9","pending":[{"id":"p1","kind":"thinking","text":"Hmm","since":960,"until":990},{"id":"p2","kind":"text","text":"So","since":991},{"id":"p3","kind":"song","text":"La","since":1}],
            "landed":{"p0":"e9"},"phase":{"kind":"tool","label":"Running npm test"},
            "tools":[{"id":"tool:a","name":"Execute","startedAt":970,"phase":"running","output":"ok\n","more":3},{"phase":"running"}],
            "waiting":{"kind":"permission","toolId":"tool:a"},
            "settings":{"model":"claude-opus-5-5","modelName":"Opus 5.5","reasoningEffort":"high","interactionMode":"spec","autonomyLevel":"medium"}}"""
        val live = ThreadLive.of(OfficeJson.parseToJsonElement(json))!!
        assertEquals(4L, live.rev)
        assertEquals(ThreadLive.Status.Pondering, live.status)
        assertEquals(listOf(ThreadLive.Pending("p1", ThreadLive.PendingKind.Thinking, "Hmm", 960, 990), ThreadLive.Pending("p2", ThreadLive.PendingKind.Text, "So", 991)), live.pending)
        assertEquals(mapOf("p0" to "e9"), live.landed)
        assertEquals(ThreadLive.Phase(ThreadLive.PhaseKind.Tool, "Running npm test"), live.phase)
        assertEquals(1, live.tools.size)
        assertEquals(3, live.tools.single().more)
        assertEquals(ThreadLive.Waiting("permission", "tool:a"), live.waiting)
        val s = live.settings!!
        assertEquals("spec", s.interactionMode)
        assertEquals("Opus 5.5", s.modelName)
    }
    @Test
    fun skipsWhatItCantRead() {
        assertEquals(null, ThreadLive.of(OfficeJson.parseToJsonElement("""{"rev":1,"at":2,"status":"dancing"}""")))
        assertEquals(null, ThreadLive.of(OfficeJson.parseToJsonElement("""{"at":2,"status":"idle"}""")))
        assertEquals(null, ThreadLive.of(OfficeJson.parseToJsonElement("""{"rev":1,"at":2,"status":"idle"}"""))!!.phase)
    }
    @Test
    fun entriesCarryTheirTimes() {
        val e = ThreadEntry.of(OfficeJson.parseToJsonElement("""{"id":"t1","seq":3,"role":"assistant","kind":"thinking","text":"x","at":1700000000000,"tookMs":4200,"child":"c1"}"""))!!
        assertEquals(1_700_000_000_000L, e.at)
        assertEquals(4200L, e.tookMs)
        assertEquals("c1", e.child)
        assertEquals(null, e.doneAt)
    }
}
