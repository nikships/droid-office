package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import androidx.compose.animation.core.*
import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first

/** How much of the live line a reply takes over: nothing, its words while the first of the reply are on their way, or all but the glyph. */
internal enum class LiveSilence { None, Coming, Spoken }
/**
 * [texts]: the replies being written, and whether any of each shows. [stands]: whether one is the last thing on the page.
 * After a reply, whether an answer or a word in between, the line stays silent until it has something else to say.
 */
@Composable internal fun liveSilence(line: ThreadLiveLine?, texts: List<Boolean>, stands: Boolean): LiveSilence {
    val replying = line?.kind == ThreadLive.PhaseKind.Reply
    val waits = replying && texts.isNotEmpty() && texts.none { it }
    var spoken by remember { mutableStateOf(false) }
    if (line != null) { if (replying) { if (!waits) spoken = true } else if (!line.saysNothing) spoken = false else if (stands || texts.any { it }) spoken = true }
    // What can't be shown for longer, such as a table that is still growing, is told instead.
    var long by remember { mutableStateOf(false) }
    LaunchedEffect(waits) { long = false; if (waits) { delay(COMING_MS); long = true } }
    return if (spoken) LiveSilence.Spoken else if (waits && !long) LiveSilence.Coming else LiveSilence.None
}
private const val COMING_MS = 400L
/** What the live line says: a [label], and the latest sentence of the [thought] that is growing. */
internal data class LiveTelling(val label: String = "", val said: String = "", val thought: String? = null) {
    /** A sentence that grows is still the same one. */
    fun sameSentence(other: LiveTelling) = thought == other.thought && said.take(START) == other.said.take(START)
    private companion object { const val START = 16 }
}
/**
 * The words of the live line. Old ones leave before new ones come, so two are never read on top of each other. A
 * sentence stays long enough to be read while its thought goes on, and the newest is next. What is no longer true
 * only leaves, whatever was under way.
 */
@Stable internal class LiveWords {
    var shown by mutableStateOf(LiveTelling())
        private set
    private var next by mutableStateOf(LiveTelling())
    val ink = Animatable(1f)
    val saidInk = Animatable(1f)
    /** [atOnce]: the new words are there in this very frame. */
    @Composable fun follow(telling: LiveTelling, atOnce: Boolean, motion: Boolean) {
        next = telling
        if (atOnce || !motion || (shown.label == telling.label && shown.sameSentence(telling))) shown = telling
        LaunchedEffect(motion) { if (motion) run() else { ink.snapTo(1f); saidInk.snapTo(1f) } }
    }
    private fun relabelled() = next.label != shown.label
    /** The thought whose sentence stands here is over. */
    private fun ended() = shown.said.isNotEmpty() && next.thought != shown.thought
    private fun movedOn() = ended() || (next.said.isNotEmpty() && !next.sameSentence(shown))
    private suspend fun run() {
        var since = 0L
        while (true) {
            snapshotFlow { relabelled() || movedOn() }.first { it }
            if (!relabelled()) {
                if (shown.said.isEmpty()) saidInk.snapTo(0f) else {
                    while (!relabelled() && !ended() && withFrameMillis { it } - since < SAID_MS) continue
                    if (!relabelled()) saidInk.fade(0f, OUT_MS) { relabelled() }
                }
                if (!relabelled()) {
                    if (ended() || next.said.isNotEmpty()) shown = next
                    saidInk.fade(1f, IN_MS) { relabelled() || ended() }
                    since = withFrameMillis { it }
                    continue
                }
            }
            if (shown.label.isEmpty()) ink.snapTo(0f) else ink.fade(0f, OUT_MS)
            saidInk.snapTo(1f)
            shown = next
            ink.fade(1f, IN_MS) { relabelled() }
            since = withFrameMillis { it }
        }
    }
    private suspend fun Animatable<Float, AnimationVector1D>.fade(to: Float, ms: Int, unless: () -> Boolean = { false }) {
        val from = value
        var began = 0L
        do {
            val now = withFrameMillis { it }
            if (unless()) return
            if (began == 0L) began = now - FRAME_MS
            val done = ((now - began).toFloat() / ms).coerceAtMost(1f)
            snapTo(from + (to - from) * FastOutSlowInEasing.transform(done))
        } while (done < 1f)
    }
    companion object { const val OUT_MS = 80; private const val IN_MS = 120; private const val SAID_MS = 1_600L; private const val FRAME_MS = 16L }
}
