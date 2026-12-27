package ai.factory.droidoffice.core
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.sign

/**
 * What is still missing between where something is and where it should be. Growth adds to [gap] and
 * every frame takes some away, critically damped: the approach retargets as more arrives, never
 * overshoots and never turns back. What is only a line or two away it reaches sooner than a page:
 * words may be waiting for the room. However far it is, it goes no faster than eyes can follow. [density] is how many of its pixels make a dp.
 */
class ThreadFollow(private val density: Float = 1f) {
    var gap = 0f
        private set
    private var speed = 0f
    /** How long nothing has come, in ms, and whether what flows comes piece by piece. */
    private var quiet = 0.0
    private var pieces = false
    val resting: Boolean get() = gap == 0f
    fun grew(by: Float) {
        val next = gap + by
        if (next == 0f || next * gap < 0f) speed = 0f
        gap = next
        if (by > 0f) { if (quiet > SAME_PIECE_MS) pieces = true; quiet = 0.0 }
    }
    fun stop() { gap = 0f; speed = 0f; quiet = 0.0; pieces = false }
    /** [share] is the most of the gap it may leave, for growth that has to end together with some other motion. [near]: how fast it closes a small gap. */
    fun step(ms: Double, share: Double = 1.0, near: Double = STIFF, far: Double = STIFFNESS): Float {
        if (resting) return 0f
        val before = gap
        val t = ms.coerceIn(0.0, LONGEST_FRAME_MS) / 1_000
        val stiffness = near + (far - near) * (abs(gap) / density / FAR).coerceAtMost(1f)
        val drive = speed + stiffness * gap
        val decay = exp(-stiffness * t)
        var next = ((gap + drive * t) * decay).toFloat()
        speed = ((speed - stiffness * drive * t) * decay).toFloat()
        val most = (FASTEST * density * t).toFloat()
        if (abs(gap) - abs(next) > most) { next = gap - most * sign(gap); speed = -FASTEST * density * sign(gap) }
        if (next.isNaN() || abs(next) < SETTLED || next * gap < 0f) stop() else if (abs(next) < abs(gap)) gap = next
        if (abs(gap) > abs(before) * share) { gap = (before * share).toFloat(); if (abs(gap) < SETTLED) stop() }
        return gap
    }
    /** One step of the nearest [part] of it alone; the rest stays away. */
    fun first(ms: Double, part: Float): Float {
        if (gap <= part) return step(ms)
        if (part <= 0f) { speed = 0f; return gap }
        val rest = gap - part
        gap = part
        step(ms)
        gap += rest
        return gap
    }
    /**
     * One step of a reply that is still being written. It keeps going at one speed, which takes up what is waiting to be
     * shown and gives it back only slowly, so the pieces it comes in aren't felt. It brakes where nothing more is known.
     * Only what is missing of its [first] line is wanted sooner.
     */
    fun flow(ms: Double, first: Float = 0f): Float {
        if (resting) return 0f
        val before = gap
        val pace = speed
        if (first > 0f) first(ms, first)
        val sooner = gap
        val sprint = speed
        val t = (ms.coerceIn(0.0, LONGEST_FRAME_MS) / 1_000).toFloat()
        val far = abs(before)
        val held = abs(pace)
        quiet += ms
        if (quiet > NO_MORE_MS) pieces = false
        val wanted = far / if (pieces) FLOW_PIECES else FLOW_TIME
        val fast = (held + (wanted - held) * (1 - exp(-t / if (pieces) FLOW_ADAPT else if (wanted > held) FLOW_RISE else FLOW_FALL)))
            .coerceAtMost(far * FLOW_BRAKE).coerceAtMost(FASTEST * density)
        val next = far - fast * t
        if (next < SETTLED) { stop(); return 0f }
        gap = next * sign(before); speed = -fast * sign(before)
        if (first > 0f && abs(sooner) < next) { gap = sooner; speed = sprint }
        return gap
    }
    companion object {
        const val STIFFNESS = 16.0
        /** Seconds: what is waiting is shown in about this long, and how slowly the pace takes up more or less. */
        private const val FLOW_TIME = 0.25f
        /** Longer while pieces keep coming, so there is always some left until the next one. */
        private const val FLOW_PIECES = 0.33f
        private const val FLOW_ADAPT = 0.25f
        private const val FLOW_RISE = 0.08f
        private const val FLOW_FALL = 0.4f
        private const val FLOW_BRAKE = 20f
        private const val SAME_PIECE_MS = 100.0
        private const val NO_MORE_MS = 400.0
        private const val STIFF = 26.0
        /** The rest of something finished, which is wanted sooner. */
        const val STIFF_LAST = 72.0
        /** A row others wait for. */
        const val STIFF_AWAITED = 56.0
        private const val FAR = 240f
        /** In dp a second. */
        private const val FASTEST = 2_700f
        private const val LONGEST_FRAME_MS = 64.0
        private const val SETTLED = 0.5f
    }
}
object ThreadScroll {
    /** Distance from the end, in dp, at which a reader who left it is offered the way back. */
    const val JUMP = 120f
    /** How close to the end, in dp, a reader has to return for the page to follow again. */
    const val REJOIN = 24f
    const val AT_END = 2f
    fun showJump(following: Boolean, fromEnd: Float): Boolean = !following && fromEnd > JUMP
    /** Whether the page follows its end after the reader let go of it, [fromEnd] dp away and last moving [back] or not. */
    fun rejoins(fromEnd: Float, back: Boolean): Boolean = fromEnd <= if (back) AT_END else REJOIN
    /** How far to move so a row that just opened shows as much as fits, without losing its first line. */
    fun reveal(top: Float, bottom: Float, viewport: Float): Float = (bottom - viewport).coerceAtLeast(0f).coerceAtMost(top.coerceAtLeast(0f))
}
