package ai.factory.droidoffice.core
import ai.factory.droidoffice.core.ThreadReturns.Message
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class ThreadReturnsTest {
    /** One worker's message box, as the composer keeps it. */
    private class Draft(var text: String = "", val images: MutableList<String> = mutableListOf()) {
        fun fill(returns: ThreadReturns, workerId: String) = returns.place(workerId, 10 - images.size) { messages ->
            text = ThreadCompose.giveBack(text, text.length, messages.map { it.text }).value
            images += messages.flatMap { it.images }
        }
    }
    private val sent = mutableListOf<String>()
    private var online = true
    private val returns = ThreadReturns { if (online) sent += it; online }
    private fun taken(workerId: String, vararg ids: String) = ClientMsg.returnedTaken(workerId, ids.toList())
    private fun pictures(name: String, count: Int) = List(count) { "$name$it" }

    @Test
    fun putsMessagesAboveTheDraftAndOnlyThenTellsTheOffice() {
        val draft = Draft("and ship it")
        returns.watch("w1", true)
        returns.offer("w1", listOf(Message("a", "Skip three\nThen stop", listOf("p1")), Message("b", "", listOf("p2")), Message("c", "Run it again")))
        assertEquals(emptyList(), sent)
        returns.place("w1", 10) { messages ->
            assertEquals(emptyList(), sent)
            draft.text = ThreadCompose.giveBack(draft.text, 0, messages.map { it.text }).value
            draft.images += messages.flatMap { it.images }
        }
        assertEquals("Skip three\nThen stop\n\nRun it again\n\nand ship it", draft.text)
        assertEquals(listOf("p1", "p2"), draft.images)
        assertEquals(listOf(taken("w1", "a", "b", "c")), sent)
        assertNull(returns.state.value.offers["w1"])
    }
    @Test
    fun anotherWorkersDraftNeverTakesThem() {
        val other = Draft("for two")
        returns.watch("w2", true)
        returns.offer("w1", listOf(Message("a", "for one")))
        other.fill(returns, "w2")
        returns.watch("w1", true)
        returns.offer("w1", listOf(Message("a", "for one")))
        other.fill(returns, "w2")
        assertEquals("for two", other.text)
        assertEquals(emptyList(), sent)
        val own = Draft().also { it.fill(returns, "w1") }
        assertEquals("for one", own.text)
        assertEquals(listOf(taken("w1", "a")), sent)
    }
    @Test
    fun aMessageOfferedAgainIsConfirmedAgainButNotPlacedAgain() {
        val draft = Draft()
        returns.watch("w1", true)
        returns.offer("w1", listOf(Message("a", "one")))
        draft.fill(returns, "w1")
        returns.offer("w1", listOf(Message("a", "one"), Message("b", "two")))
        draft.fill(returns, "w1")
        assertEquals("two\n\none", draft.text)
        returns.offer("w1", listOf(Message("a", "one"), Message("b", "two")))
        draft.fill(returns, "w1")
        assertEquals("two\n\none", draft.text)
        assertEquals(listOf(taken("w1", "a"), taken("w1", "a"), taken("w1", "b"), taken("w1", "a", "b")), sent)
    }
    @Test
    fun aMessageWhosePicturesDoNotFitWaitsForRoom() {
        val draft = Draft("mine", pictures("own", 4).toMutableList())
        returns.watch("w1", true)
        returns.offer("w1", listOf(Message("a", "six", pictures("a", 6)), Message("b", "one more", pictures("b", 1)), Message("c", "words only")))
        draft.fill(returns, "w1")
        assertEquals("six\n\nwords only\n\nmine", draft.text)
        assertEquals(10, draft.images.size)
        draft.fill(returns, "w1")
        assertEquals(listOf(taken("w1", "a", "c")), sent)
        draft.text = ""; draft.images.clear()
        draft.fill(returns, "w1")
        assertEquals("one more", draft.text)
        assertEquals(listOf("b0"), draft.images)
        assertEquals(taken("w1", "b"), sent.last())
    }
    @Test
    fun aConnectionLostBeforeTheOfficeHearsLeavesOneCopy() {
        val draft = Draft("typed")
        returns.watch("w1", true)
        returns.offer("w1", listOf(Message("a", "back")))
        online = false
        draft.fill(returns, "w1")
        returns.withdraw(); returns.watch("w1", false)
        online = true
        returns.watch("w1", true)
        returns.offer("w1", listOf(Message("a", "back")))
        draft.fill(returns, "w1")
        assertEquals("back\n\ntyped", draft.text)
        assertEquals(listOf(taken("w1", "a")), sent)
    }
    @Test
    fun anOfferIsGoneWithTheConnectionOrTheWatchAndComesBackWithTheNext() {
        val draft = Draft()
        returns.watch("w1", true)
        returns.offer("w1", listOf(Message("a", "back")))
        returns.withdraw()
        draft.fill(returns, "w1")
        returns.offer("w1", listOf(Message("a", "back")))
        returns.watch("w1", false)
        draft.fill(returns, "w1")
        assertEquals("", draft.text)
        assertEquals(emptyList(), sent)
        returns.watch("w1", true)
        returns.offer("w1", listOf(Message("a", "back")))
        draft.fill(returns, "w1")
        assertEquals("back", draft.text)
        assertEquals(listOf(taken("w1", "a")), sent)
    }
}
