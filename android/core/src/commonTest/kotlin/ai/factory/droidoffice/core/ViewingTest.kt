package ai.factory.droidoffice.core
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
class ViewingTest {
    @Test fun aPageThatLeavesLateDoesNotSpeakForTheOneThatReplacedIt() {
        val viewing = Viewing(); val old = Any(); val new = Any()
        viewing.show(old, "w1"); viewing.show(new, "w1"); viewing.leave(old)
        assertEquals("w1", viewing.workerId)
        viewing.leave(new)
        assertNull(viewing.workerId)
    }
}
