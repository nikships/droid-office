package ai.factory.droidoffice.core
import kotlin.math.*
/** The Thread live line's reading (`contextLabel` in `src/shared/thread-live.ts`): `Context: ~170k / 250k tokens`, `Context: ~111k tokens` with no limit, or `Context: 42%`. */
fun contextLabel(context: WorkerContext?, percent: Int?): String? {
    val used = context?.used?.takeIf { it >= 0 }
    if (used != null) return "Context: ~${compactCount(used)}${context?.limit?.takeIf { it > 0 }?.let { " / ${compactCount(it)}" }.orEmpty()} tokens"
    return percent?.takeIf { it in 0..100 }?.let { "Context: $it%" }
}
/** The live line's reading for a worker (`liveContextLabel`): its own reading when the office sends one, else the Thread's live `context` or `contextPercent`. */
fun liveContextLabel(w: WorkerInfo, live: ThreadLive?): String? = if (w.context != null || w.contextPercent != null) contextLabel(w.context, w.contextPercent) else live?.contextLabel()
/**
 * The worker screen's context meter, as `contextMeter` in `src/shared/thread-live.ts` builds the web pane's: tokens over their limit; else, or when
 * that share strays more than 3 points from Droid's footer, tokens with the footer's share; tokens alone; or the footer's share alone.
 * Unlike the web it carries no `unit` field (nothing on the phone sizes text by it), and a negative `used` counts as no tokens.
 */
data class ContextMeter(
    /** Share of the limit used, 0–100, for the line along the header; absent when only a token count is known. */
    val percent: Int?,
    /** Header text: `84.2k / 200k`, `107k · 42%` with the footer's share, `107k` alone, or `42%`. */
    val text: String,
    /** Narrow header text: the token count, else the percentage. */
    val brief: String,
    /** Spoken name: `Context 84.2k of 200k tokens`, `Context 107k tokens, 42% used`, `Context 107k tokens` or `Context 42% used`. */
    val label: String,
    /** Card line: `84.2k of 200k tokens (42%)`, `107k tokens (42% used)`, `107k tokens` or `42% used`. */
    val detail: String,
    /** Room left: before the long-context zone, else before the limit (full, or where Droid compacts); or why there is no share. */
    val room: String,
    /** Card line for a model window that differs from the limit: `Model window 872k`. */
    val window: String? = null,
    val tone: Tone,
    /** Whether the reading is past the long-context zone. */
    val past: Boolean,
) {
    enum class Tone { Calm, Zone, Full }
    companion object {
        /** Long-context zone choices as a share of the limit; 0 turns the zone off. */
        val ZONES = listOf(0, 40, 50, 60, 75)
        const val DEFAULT_ZONE = 50
        const val NOTE = "Responses can get less reliable as context fills."
        private const val FULL_AT = 90
        /** How far, in points, a computed share may stray from Droid's footer before the footer's share is shown instead. */
        private const val FOOTER_TOLERANCE = 3
        /** A worker's header reading, as `workerContextMeter` gives it: none for a shell, or for a worker asleep (exited or offline). */
        fun ofWorker(w: WorkerInfo, zone: Int): ContextMeter? = if (w.isShell || w.state.asleep) null else of(w.context, w.contextPercent, zone)
        fun of(context: WorkerContext?, contextPercent: Int?, zone: Int): ContextMeter? {
            val footer = contextPercent?.takeIf { it in 0..100 }
            val used = context?.used?.takeIf { it >= 0 }
            val stated = context?.limit?.takeIf { it > 0 }
            val own = if (used != null && stated != null) min(100.0, (used.toDouble() / stated) * 100) else null
            val limit = if (own != null && (footer == null || abs(own - footer) <= FOOTER_TOLERANCE)) stated else null
            val share = if (limit != null) own else footer?.toDouble()
            if (share == null && used == null) return null
            val percent = share?.let { jsRound(it).toInt() }
            val past = share != null && zone > 0 && share >= zone
            fun left(at: Int) = if (used != null && limit != null) compactCount(max(0.0, ceil(limit * at / 100.0 - used))) else "${max(0, at - (percent ?: 0))}%"
            val end = if (limit != null && context?.compacts == true) "until Droid compacts" else "until full"
            val room = when {
                percent == null -> "Droid doesn’t compact this session at a set size, and its model declares no window."
                zone > 0 && !past -> "${left(zone)} until the long-context zone"
                else -> "${if (past) "Past the long-context zone · " else ""}${left(100)} $end"
            }
            val tokens = used?.let { compactCount(it) }
            val cap = limit?.let { compactCount(it) }
            val amount = when { tokens == null -> "$percent% used"; cap != null -> "$tokens of $cap tokens"; else -> "$tokens tokens" }
            // Tokens without a trusted limit can still carry the footer's share beside them.
            val withShare = tokens != null && cap == null && percent != null
            return ContextMeter(
                percent = percent,
                text = when { tokens == null -> "$percent%"; cap != null -> "$tokens / $cap"; withShare -> "$tokens · $percent%"; else -> tokens },
                brief = tokens ?: "$percent%",
                label = "Context $amount${if (withShare) ", $percent% used" else ""}",
                detail = when { cap != null -> "$amount ($percent%)"; withShare -> "$amount ($percent% used)"; else -> amount },
                room = room,
                window = context?.window?.takeIf { it > 0 }?.let { "Model window ${compactCount(it)}" },
                tone = when { share != null && share >= FULL_AT -> Tone.Full; past -> Tone.Zone; else -> Tone.Calm },
                past = past,
            )
        }
    }
}
