package ai.factory.droidoffice.ui.worker

import kotlin.math.floor
import kotlin.math.min

/**
 * How tall the composer's message field may grow so the send row stays on screen.
 * The numbers match [Composer]: body text is 24sp, the field's own padding is 14+6, and the
 * button row is 4+38+10. A landscape phone leaves about 200dp above the keyboard. The header
 * row is the 48dp back button plus 6+4 of padding.
 */
object ComposerBudget {
    const val LINE_SP = 24f
    const val FIELD_PAD_DP = 20f
    const val SEND_ROW_DP = 52f
    const val HEADER_DP = 58f
    const val QUICK_KEYS_DP = 50f
    const val LANDSCAPE_ABOVE_IME_DP = 200f
    const val IME_LINES = 3
    const val REST_LINES = 6

    data class Fit(val lines: Int, val fieldMaxDp: Float)

    /** Space for the composer after the header and, in Raw TTY, the quick-key row. */
    fun room(aboveImeDp: Float, quickKeys: Boolean, headerDp: Float = HEADER_DP): Float =
        (aboveImeDp - headerDp - if (quickKeys) QUICK_KEYS_DP else 0f).coerceAtLeast(0f)

    /** What the fixed 3-line keyboard cap costs, including the send row. */
    fun fixedImeHeight(fontScale: Float, quickKeys: Boolean = false): Float =
        (if (quickKeys) QUICK_KEYS_DP else 0f) + FIELD_PAD_DP + IME_LINES * LINE_SP * fontScale + SEND_ROW_DP

    fun fit(availableDp: Float, fontScale: Float, ime: Boolean, shell: Boolean): Fit {
        val scale = fontScale.coerceAtLeast(0.5f)
        val preferred = if (shell) 1 else if (ime) IME_LINES else REST_LINES
        if (shell) return Fit(preferred, if (availableDp > 0f) availableDp else Float.POSITIVE_INFINITY)
        if (availableDp <= 0f) return Fit(1, 0f)
        val line = LINE_SP * scale
        val textRoom = (availableDp - SEND_ROW_DP - FIELD_PAD_DP).coerceAtLeast(0f)
        val fitted = floor(textRoom / line).toInt()
        val lines = if (fitted <= 0) 1 else min(preferred, fitted)
        val natural = lines * line + FIELD_PAD_DP
        val fieldMax = min(natural, (availableDp - SEND_ROW_DP).coerceAtLeast(0f))
        return Fit(lines, fieldMax)
    }
}
