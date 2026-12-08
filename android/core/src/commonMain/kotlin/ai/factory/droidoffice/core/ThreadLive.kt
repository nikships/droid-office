package ai.factory.droidoffice.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * What a worker's turn is doing right now, beyond what its session file says yet (`ThreadLive` in
 * src/shared/thread-live.ts, sent as `thread.live` while `thread.watch` is on): its phase for the
 * status line, the message it is still writing, the tools running, and its session settings. Each
 * one replaces the last whole; [ThreadLiveState] keeps the newest by [rev].
 */
data class ThreadLive(
    val rev: Long,
    /** The office's clock when it was worked out: timers offset by how far this phone's clock is from it. */
    val at: Long,
    val status: Status,
    val working: String,
    val label: String? = null,
    val turnStartedAt: Long? = null,
    val phaseSince: Long? = null,
    /** The newest entry the office had: [stream] belongs after it, and only while it is still the newest here. */
    val after: String? = null,
    val stream: Stream? = null,
    val tools: List<Tool> = emptyList(),
    val waiting: Waiting? = null,
    val settings: ThreadSessionSettings? = null,
    /** The office-driven rewind in progress, if any. */
    val rewind: Rewind? = null,
    /** Droid's side chat (/btw) as the terminal shows it, while it is open. */
    val side: String? = null,
) {
    /** Factory's droidStatusIndicator states. */
    enum class Status(val wire: String) {
        Idle("idle"),
        Pondering("pondering"),
        Responding("responding"),
        Waiting("waiting"),
        Compacting("compacting");

        companion object {
            fun of(wire: String?): Status? = entries.firstOrNull { it.wire == wire }
        }
    }

    /** The assistant message being written, as plain text read off the terminal. */
    data class Stream(val kind: String, val text: String, val since: Long)

    data class Tool(
        val id: String?,
        val name: String,
        val startedAt: Long,
        /** `running` or `waiting_permission`. */
        val phase: String,
        val session: String? = null,
        val output: String? = null,
        val more: Int? = null,
    )

    /** `permission`, `question`, `spec` or `other`, and the call it asks about. */
    data class Waiting(val kind: String, val toolId: String? = null)

    data class Rewind(val entryId: String, val since: Long)

    /** The one thing a worker's foreground turn is doing now, as the Thread says it (`ThreadLivePhase`). */
    data class Phase(
        val kind: PhaseKind,
        val label: String,
        /** Other foreground calls running beside the one named ("+2 running"). */
        val more: Int = 0,
        /** False when another row owns it on the web: the decision card, the setup card, the growing reply or the live thought. */
        val line: Boolean,
    )

    enum class PhaseKind { Blocked, Operation, Reply, Tool, Thinking, Working }

    /** The live Activity row's running call ([ThreadRow.Activity.running]) and how many run beside it. */
    data class Running(val label: String, val more: Int = 0)

    /**
     * The turn's primary live phase, by evidence, as `threadLivePhase` in src/shared/thread-live.ts: a
     * request blocking on the owner wins, then a real operation (compaction, retry), then
     * arriving reply text, then the running foreground call, then explicit reasoning, then plain work.
     * Null when the turn is idle.
     */
    fun phase(running: Running? = null): Phase? {
        val blocked = waiting?.kind ?: when {
            working == "waiting_for_tool_confirmation" -> "permission"
            else -> null
        }
        if (blocked != null) return Phase(PhaseKind.Blocked, BLOCKED[blocked] ?: "Needs your input", line = false)
        if (working == "idle") return null
        if (working == "compacting_conversation") return Phase(PhaseKind.Operation, "Compacting conversation", line = true)
        label?.takeIf { RETRY.containsMatchIn(it) }?.let { return Phase(PhaseKind.Operation, it, line = true) }
        if (stream?.kind == "text" && stream.text.isNotBlank()) return Phase(PhaseKind.Reply, "Writing reply", line = false)
        // Calls the conversation file doesn't hold yet; a subagent's own calls don't keep this turn busy.
        val unfiled = tools.filter { it.id == null && it.session == null }
        if (running != null) return Phase(PhaseKind.Tool, running.label, running.more + unfiled.size, line = true)
        unfiled.lastOrNull()?.let { return Phase(PhaseKind.Tool, "Running ${toolName(it.name)}", unfiled.size - 1, line = true) }
        val thought = stream?.kind == "thinking" && stream.text.isNotBlank()
        if (thought || working == "thinking") return Phase(PhaseKind.Thinking, "Thinking", line = !thought)
        // Streaming with no text yet is no reply: the model streams a call it is writing (a file, a command) the same way.
        return Phase(PhaseKind.Working, "Working", line = true)
    }

    companion object {
        /** Mirrors `liveStatus` in src/shared/thread-live.ts. */
        fun liveStatus(working: String, waiting: Boolean = false): Status = when {
            waiting || working == "waiting_for_tool_confirmation" -> Status.Waiting
            working == "streaming_assistant_message" -> Status.Responding
            working == "compacting_conversation" -> Status.Compacting
            working == "working" || working == "thinking" || working == "executing_tool" -> Status.Pondering
            else -> Status.Idle
        }

        private val BLOCKED = mapOf("permission" to "Needs approval", "question" to "Waiting for your answer", "spec" to "Awaiting review")
        private val RETRY = Regex("retry|error|fail", RegexOption.IGNORE_CASE)
        private val CAMEL = Regex("([a-z0-9])([A-Z])")
        private val NON_WORD = Regex("[^a-zA-Z0-9]+")

        /** A tool's name in words, as `threadToolName` in src/shared/thread-presentation/format.ts says it. */
        fun toolName(name: String): String =
            name.replace(CAMEL, "$1 $2").split(NON_WORD).filter { it.isNotEmpty() }
                .joinToString(" ") { word -> word.replaceFirstChar { it.uppercaseChar() } }
                .ifEmpty { name }

        fun of(e: JsonElement?): ThreadLive? {
            val o = e as? JsonObject ?: return null
            val rev = o.long("rev") ?: return null
            val at = o.long("at") ?: return null
            val status = Status.of(o.str("status")) ?: return null
            return ThreadLive(
                rev = rev,
                at = at,
                status = status,
                working = o.str("working") ?: "idle",
                label = o.str("label"),
                turnStartedAt = o.long("turnStartedAt"),
                phaseSince = o.long("phaseSince"),
                after = o.str("after"),
                stream = (o["stream"] as? JsonObject)?.let { s ->
                    val text = s.str("text") ?: return@let null
                    Stream(s.str("kind") ?: "text", text.take(STREAM_CHARS), s.long("since") ?: at)
                },
                tools = (o["tools"] as? JsonArray)?.mapNotNull { t ->
                    val obj = t as? JsonObject ?: return@mapNotNull null
                    val name = obj.str("name") ?: return@mapNotNull null
                    Tool(
                        id = obj.str("id"),
                        name = name,
                        startedAt = obj.long("startedAt") ?: at,
                        phase = obj.str("phase") ?: "running",
                        session = obj.str("session"),
                        output = obj.str("output")?.take(STREAM_CHARS),
                        more = obj.long("more")?.toInt(),
                    )
                }?.take(64).orEmpty(),
                waiting = (o["waiting"] as? JsonObject)?.let { Waiting(it.str("kind") ?: "other", it.str("toolId")) },
                settings = ThreadSessionSettings.of(o["settings"]),
                rewind = (o["rewind"] as? JsonObject)?.let { r -> r.str("entryId")?.let { Rewind(it, r.long("since") ?: at) } },
                side = (o["side"] as? JsonObject)?.str("text")?.take(STREAM_CHARS),
            )
        }

        private const val STREAM_CHARS = 40_000
    }
}

/** A session's model, effort, mode and autonomy, from its `settings.json` next to the session file. */
data class ThreadSessionSettings(
    val model: String? = null,
    val modelName: String? = null,
    val reasoningEffort: String? = null,
    /** `auto` or `spec`. */
    val interactionMode: String? = null,
    /** `off`, `low`, `medium` or `high`. */
    val autonomyLevel: String? = null,
    val autonomyMode: String? = null,
) {
    companion object {
        fun of(e: JsonElement?): ThreadSessionSettings? {
            val o = e as? JsonObject ?: return null
            return ThreadSessionSettings(
                model = o.str("model"),
                modelName = o.str("modelName"),
                reasoningEffort = o.str("reasoningEffort"),
                interactionMode = o.str("interactionMode"),
                autonomyLevel = o.str("autonomyLevel"),
                autonomyMode = o.str("autonomyMode"),
            )
        }
    }
}

/** The newest [ThreadLive] for one worker's session: one with a [ThreadLive.rev] no newer than what is held is dropped. */
class ThreadLiveState {
    var session: String? = null
        private set
    var live: ThreadLive? = null
        private set

    /** True when [next] replaced what was held. */
    fun receive(sessionId: String?, next: ThreadLive): Boolean = receive(sessionId, next, sessionId)

    /** The visible worker's session must match, including when it has no session yet. */
    fun receive(sessionId: String?, next: ThreadLive, expectedSession: String?): Boolean {
        if (sessionId != expectedSession) return false
        val held = live
        if (held != null && sessionId == session && next.rev <= held.rev) return false
        session = sessionId
        live = next
        return true
    }

    fun clear() {
        session = null
        live = null
    }
}

private fun JsonObject.long(k: String): Long? = (this[k] as? JsonPrimitive)?.let { p ->
    if (p is JsonNull) null else p.contentOrNull?.toDoubleOrNull()?.takeIf { it.isFinite() }?.toLong()
}

private fun JsonObject.str(k: String): String? = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.content
