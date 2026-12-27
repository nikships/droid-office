package ai.factory.droidoffice.core
import kotlinx.serialization.json.*
data class ThreadLive(
    val rev: Long, val at: Long, val status: Status, val after: String? = null,
    val prompt: Prompt? = null, val pending: List<Pending> = emptyList(), val landed: Map<String, String> = emptyMap(), val phase: Phase? = null,
    val tools: List<Tool> = emptyList(), val waiting: Waiting? = null,
    val settings: ThreadSessionSettings? = null, val side: String? = null,
    val context: ContextUsage? = null, val contextPercent: Int? = null,
) {
    data class ContextUsage(val used: Long, val limit: Long)
    fun contextLabel(): String? = context?.let { "Context: ~${it.used} / ${it.limit} tokens" } ?: contextPercent?.let { "Context: $it%" }
    enum class Status(val wire: String) {
        Idle("idle"), Pondering("pondering"), Responding("responding"), Waiting("waiting"), Compacting("compacting");
        companion object { fun of(wire: String?) = entries.firstOrNull { it.wire == wire } }
    }
    /** What starts the next turn, until the message that carries its entry. */
    data class Prompt(val id: String, val text: String, val since: Long)
    /** Something the turn has written that the transcript doesn't hold yet. [until] is set once it is finished. */
    data class Pending(val id: String, val kind: PendingKind, val text: String, val since: Long, val until: Long? = null)
    enum class PendingKind(val wire: String) { Thinking("thinking"), Text("text") }
    data class Tool(val id: String?, val name: String, val startedAt: Long, val phase: String, val session: String? = null, val output: String? = null, val more: Int? = null)
    data class Waiting(val kind: String, val toolId: String? = null)
    /** What the turn is doing, worded and steadied by the office. Absent once the turn is over. */
    data class Phase(val kind: PhaseKind, val label: String, val startedAt: Long? = null)
    enum class PhaseKind(val wire: String) { Blocked("blocked"), Operation("operation"), Reply("reply"), Tool("tool"), Thinking("thinking"), Working("working") }
    companion object {
        internal const val BACKGROUND_LABEL = "Waiting for background work"
        private const val STREAM_CHARS = 40_000
        fun of(e: JsonElement?): ThreadLive? {
            val o = e as? JsonObject ?: return null
            val rev = o.long("rev") ?: return null; val at = o.long("at") ?: return null
            val status = Status.of(o.str("status")) ?: return null
            return ThreadLive(
                rev = rev, at = at, status = status, after = o.str("after"),
                prompt = (o["prompt"] as? JsonObject)?.let { p -> Prompt(p.str("id")?.takeIf { it.isNotEmpty() } ?: return@let null, p.str("text")?.takeIf { it.isNotBlank() } ?: return@let null, p.long("since") ?: at) },
                pending = (o["pending"] as? JsonArray)?.mapNotNull { p -> val obj = p as? JsonObject ?: return@mapNotNull null
                    val kind = PendingKind.entries.firstOrNull { it.wire == obj.str("kind") } ?: return@mapNotNull null
                    Pending(obj.str("id")?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null, kind, obj.str("text").orEmpty(), obj.long("since") ?: at, obj.long("until"))
                }.orEmpty(),
                landed = (o["landed"] as? JsonObject)?.let { l -> l.keys.mapNotNull { k -> l.str(k)?.let { k to it } }.toMap() }.orEmpty(),
                phase = (o["phase"] as? JsonObject)?.let { p -> val kind = PhaseKind.entries.firstOrNull { it.wire == p.str("kind") } ?: return@let null
                    Phase(kind, p.str("label")?.takeIf { it.isNotBlank() } ?: return@let null, p.long("startedAt"))
                },
                tools = (o["tools"] as? JsonArray)?.mapNotNull { t -> val obj = t as? JsonObject ?: return@mapNotNull null
                    val name = obj.str("name") ?: return@mapNotNull null
                    Tool(obj.str("id"), name, obj.long("startedAt") ?: at, obj.str("phase") ?: "running", obj.str("session"), obj.str("output")?.take(STREAM_CHARS), obj.long("more")?.toInt())
                }?.take(64).orEmpty(),
                waiting = (o["waiting"] as? JsonObject)?.let { Waiting(it.str("kind") ?: "other", it.str("toolId")) },
                settings = ThreadSessionSettings.of(o["settings"]),
                side = (o["side"] as? JsonObject)?.str("text")?.take(STREAM_CHARS),
                context = (o["context"] as? JsonObject)?.let { c ->
                    val used = c.count("used") ?: return@let null
                    val limit = c.count("limit")?.takeIf { it > 0 } ?: return@let null
                    ContextUsage(used, limit)
                },
                contextPercent = o.count("contextPercent")?.takeIf { it <= 100 }?.toInt(),
            )
        }
    }
}
data class ThreadSessionSettings(val model: String? = null, val modelName: String? = null, val reasoningEffort: String? = null, val interactionMode: String? = null, val autonomyLevel: String? = null, val autonomyMode: String? = null) {
    companion object {
        fun of(e: JsonElement?): ThreadSessionSettings? = (e as? JsonObject)?.let {
            ThreadSessionSettings(it.str("model"), it.str("modelName"), it.str("reasoningEffort"), it.str("interactionMode"), it.str("autonomyLevel"), it.str("autonomyMode"))
        }
    }
}
private fun JsonObject.long(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull?.toDoubleOrNull()?.takeIf(Double::isFinite)?.toLong()
private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.content
private fun JsonObject.count(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull?.takeIf { it in 0..9_007_199_254_740_991L }
