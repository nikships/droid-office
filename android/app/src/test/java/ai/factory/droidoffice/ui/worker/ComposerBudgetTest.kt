package ai.factory.droidoffice.ui.worker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ComposerBudgetTest {
    private fun staysOnScreen(aboveIme: Float, fontScale: Float, ime: Boolean, quickKeys: Boolean) {
        val room = ComposerBudget.room(aboveIme, quickKeys)
        val fit = ComposerBudget.fit(room, fontScale, ime, shell = false)
        assertTrue(
            "field ${fit.fieldMaxDp} + send ${ComposerBudget.SEND_ROW_DP} exceeds $room",
            fit.fieldMaxDp + ComposerBudget.SEND_ROW_DP <= room + 0.01f,
        )
    }

    @Test
    fun portraitKeepsThreeLinesWithTheKeyboardAndSixWithout() {
        val room = ComposerBudget.room(800f, quickKeys = false)
        assertEquals(6, ComposerBudget.fit(room, 1f, ime = false, shell = false).lines)
        assertEquals(3, ComposerBudget.fit(room, 1f, ime = true, shell = false).lines)
        assertEquals(3, ComposerBudget.fit(room, 1.3f, ime = true, shell = false).lines)
        assertEquals(3, ComposerBudget.fit(room, 2f, ime = true, shell = false).lines)
        staysOnScreen(800f, 2f, ime = true, quickKeys = false)
    }

    @Test
    fun landscapeKeyboardUsedToPushTheSendRowOff() {
        val above = ComposerBudget.LANDSCAPE_ABOVE_IME_DP
        val room = ComposerBudget.room(above, quickKeys = false)
        // The old 3-line cap plus the header already passes the 200dp above a landscape keyboard.
        assertTrue(ComposerBudget.HEADER_DP + ComposerBudget.fixedImeHeight(1f) > above)
        assertTrue(ComposerBudget.HEADER_DP + ComposerBudget.fixedImeHeight(1.3f) > above)
        assertTrue(ComposerBudget.HEADER_DP + ComposerBudget.fixedImeHeight(2f) > above)
        staysOnScreen(above, 1f, ime = true, quickKeys = false)
        staysOnScreen(above, 1.3f, ime = true, quickKeys = false)
        staysOnScreen(above, 2f, ime = true, quickKeys = false)
        assertEquals(2, ComposerBudget.fit(room, 1f, ime = true, shell = false).lines)
        assertEquals(2, ComposerBudget.fit(room, 1.3f, ime = true, shell = false).lines)
        assertEquals(1, ComposerBudget.fit(room, 2f, ime = true, shell = false).lines)
    }

    @Test
    fun rawTtyQuickKeysKeepTheSendRowOnALandscapeKeyboard() {
        val above = ComposerBudget.LANDSCAPE_ABOVE_IME_DP
        assertTrue(ComposerBudget.HEADER_DP + ComposerBudget.fixedImeHeight(1f, quickKeys = true) > above)
        staysOnScreen(above, 1f, ime = true, quickKeys = true)
        staysOnScreen(above, 1.3f, ime = true, quickKeys = true)
        staysOnScreen(above, 2f, ime = true, quickKeys = true)
        val room = ComposerBudget.room(above, quickKeys = true)
        assertEquals(1, ComposerBudget.fit(room, 1f, ime = true, shell = false).lines)
        assertEquals(1, ComposerBudget.fit(room, 2f, ime = true, shell = false).lines)
    }
}
