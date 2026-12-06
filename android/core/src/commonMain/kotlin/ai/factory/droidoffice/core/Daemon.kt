package ai.factory.droidoffice.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

// Shared models for native local `droid daemon` workers and Thread View controls
// (mirrors src/shared/daemon.ts 1-to-1; pure KMP Kotlin + kotlinx.serialization).

/** Execution runtime for a local agent worker (`kind == "agent" && !isCloud && !remote && !isSsh`). */
object WorkerRuntime {
    const val DAEMON = "daemon"
    const val PTY = "pty"
    const val HANDING_OFF_TO_PTY = "handing_off_to_pty"
    const val HANDING_OFF_TO_DAEMON = "handing_off_to_daemon"

    fun isDaemon(runtime: String?): Boolean = runtime == DAEMON
    fun isPty(runtime: String?): Boolean = runtime == PTY
    fun isHandingOff(runtime: String?): Boolean =
        runtime == HANDING_OFF_TO_PTY || runtime == HANDING_OFF_TO_DAEMON
}

/** Per-session HTTP MCP server name injected into LocalDaemon to avoid colliding with `~/.factory/mcp.json`. */
const val OFFICE_MCP_SESSION_NAME = "droid-office-session"

/** User-level HTTP MCP server name in `~/.factory/mcp.json` used by PTY-hosted Droid CLI sessions. */
const val OFFICE_MCP_USER_NAME = "droid-office"

/** Recognizes Droid Office's MCP server name across PTY, daemon-session, and Script catalog spellings. */
fun isOfficeMcpServerName(name: String): Boolean {
    val normalized = name.trim().lowercase()
    return normalized == OFFICE_MCP_USER_NAME ||
        normalized == OFFICE_MCP_SESSION_NAME ||
        normalized == "droid_office" ||
        normalized == "droid_office_session"
}

@Serializable
data class DaemonContextUsage(
    val modelId: String = "",
    val usedTokens: Long = 0,
    val contextBudget: Long = 0,
    val freeTokens: Long = 0,
)

@Serializable
data class DaemonContextCategory(
    val name: String = "",
    val tokens: Long = 0,
    val colorKey: String? = null,
)

@Serializable
data class DaemonContextMcpServer(
    val name: String = "",
    val toolCount: Int = 0,
    val tokens: Long = 0,
)

@Serializable
data class DaemonContextSkill(
    val name: String = "",
    val location: String = "",
    val tokens: Long = 0,
)

@Serializable
data class DaemonContextDroid(
    val name: String = "",
    val location: String = "",
    val tokens: Long = 0,
)

@Serializable
data class DaemonContextBreakdown(
    val modelId: String = "",
    val usedTokens: Long = 0,
    val contextBudget: Long = 0,
    val freeTokens: Long = 0,
    val modelDisplayName: String? = null,
    val categories: List<DaemonContextCategory> = emptyList(),
    val mcpServers: List<DaemonContextMcpServer> = emptyList(),
    val skills: List<DaemonContextSkill> = emptyList(),
    val droids: List<DaemonContextDroid> = emptyList(),
)

@Serializable
data class DaemonQueuedItem(
    val requestId: String = "",
    val text: String = "",
    val createdAt: Long? = null,
)

@Serializable
data class DaemonQueueState(
    val steering: List<DaemonQueuedItem> = emptyList(),
    val queued: List<DaemonQueuedItem> = emptyList(),
) {
    val isEmpty: Boolean get() = steering.isEmpty() && queued.isEmpty()
}

@Serializable
data class AskUserPromptQuestion(
    val index: Int = 0,
    val topic: String? = null,
    val question: String = "",
    val options: List<String> = emptyList(),
    val optionDescriptions: List<String> = emptyList(),
    val multiSelect: Boolean = false,
)

@Serializable
data class PickOptionsPromptRow(
    val id: String = "",
    val label: String = "",
    val detail: String? = null,
)

/** Structured interactive RPC prompt pushed on `ThreadLive.prompt`. */
sealed interface ThreadInteractivePrompt {
    val kind: String
    val requestId: String
    val toolCallId: String?

    data class AskUser(
        override val requestId: String,
        override val toolCallId: String? = null,
        val context: String? = null,
        val blocking: Boolean = false,
        val questions: List<AskUserPromptQuestion> = emptyList(),
    ) : ThreadInteractivePrompt {
        override val kind: String get() = "ask_user"
    }

    data class ExitSpecMode(
        override val requestId: String,
        override val toolCallId: String? = null,
        val title: String? = null,
        val plan: String = "",
        val planPath: String? = null,
    ) : ThreadInteractivePrompt {
        override val kind: String get() = "exit_spec_mode"
    }

    data class PickOptions(
        override val requestId: String,
        override val toolCallId: String? = null,
        val title: String = "",
        val hint: String? = null,
        val emptyText: String? = null,
        val rows: List<PickOptionsPromptRow> = emptyList(),
        val multi: Boolean = false,
        val preselectedIds: List<String> = emptyList(),
        val initialSearch: String? = null,
    ) : ThreadInteractivePrompt {
        override val kind: String get() = "pick_options"
    }

    data class ToolPermission(
        override val requestId: String,
        override val toolCallId: String? = null,
        val toolName: String = "",
        val confirmationType: String? = null,
        val summary: String? = null,
        val command: String? = null,
        val filePath: String? = null,
        val options: List<String> = emptyList(),
    ) : ThreadInteractivePrompt {
        override val kind: String get() = "tool_permission"
    }

    companion object {
        fun of(e: JsonElement?): ThreadInteractivePrompt? {
            val o = e as? JsonObject ?: return null
            val kind = o.daemonStr("kind") ?: return null
            val requestId = o.daemonStr("requestId") ?: return null
            val toolCallId = o.daemonStr("toolCallId")
            return when (kind) {
                "ask_user" -> AskUser(
                    requestId = requestId,
                    toolCallId = toolCallId,
                    context = o.daemonStr("context"),
                    blocking = o.daemonBool("blocking") == true,
                    questions = (o["questions"] as? JsonArray)?.mapNotNull { qEl ->
                        val q = qEl as? JsonObject ?: return@mapNotNull null
                        AskUserPromptQuestion(
                            index = q.daemonInt("index") ?: 0,
                            topic = q.daemonStr("topic"),
                            question = q.daemonStr("question").orEmpty(),
                            options = q.daemonStrings("options"),
                            optionDescriptions = q.daemonStrings("optionDescriptions"),
                            multiSelect = q.daemonBool("multiSelect") == true,
                        )
                    }.orEmpty(),
                )
                "exit_spec_mode" -> ExitSpecMode(
                    requestId = requestId,
                    toolCallId = toolCallId,
                    title = o.daemonStr("title"),
                    plan = o.daemonStr("plan").orEmpty(),
                    planPath = o.daemonStr("planPath"),
                )
                "pick_options" -> PickOptions(
                    requestId = requestId,
                    toolCallId = toolCallId,
                    title = o.daemonStr("title").orEmpty(),
                    hint = o.daemonStr("hint"),
                    emptyText = o.daemonStr("emptyText"),
                    rows = (o["rows"] as? JsonArray)?.mapNotNull { rEl ->
                        val r = rEl as? JsonObject ?: return@mapNotNull null
                        val id = r.daemonStr("id") ?: return@mapNotNull null
                        PickOptionsPromptRow(
                            id = id,
                            label = r.daemonStr("label").orEmpty(),
                            detail = r.daemonStr("detail"),
                        )
                    }.orEmpty(),
                    multi = o.daemonBool("multi") == true,
                    preselectedIds = o.daemonStrings("preselectedIds"),
                    initialSearch = o.daemonStr("initialSearch"),
                )
                "tool_permission" -> ToolPermission(
                    requestId = requestId,
                    toolCallId = toolCallId,
                    toolName = o.daemonStr("toolName").orEmpty(),
                    confirmationType = o.daemonStr("confirmationType"),
                    summary = o.daemonStr("summary"),
                    command = o.daemonStr("command"),
                    filePath = o.daemonStr("filePath"),
                    options = o.daemonStrings("options"),
                )
                else -> null
            }
        }
    }
}

@Serializable
data class DaemonPromptAnswer(
    val index: Int,
    val question: String,
    val answer: String,
)

/** Wire payload for `worker.daemon.prompt_reply` (mirrors `DaemonPromptReplyPayload`). */
sealed interface DaemonPromptReplyPayload {
    val kind: String
    fun toJsonObject(): JsonObject

    data class AskUser(
        val answers: List<DaemonPromptAnswer>? = null,
        val cancelled: Boolean = false,
    ) : DaemonPromptReplyPayload {
        override val kind: String get() = "ask_user"
        override fun toJsonObject(): JsonObject = buildJsonObject {
            put("kind", "ask_user")
            if (answers != null) {
                put("answers", buildJsonArray {
                    for (a in answers) {
                        add(buildJsonObject {
                            put("index", a.index)
                            put("question", a.question)
                            put("answer", a.answer)
                        })
                    }
                })
            }
            if (cancelled) put("cancelled", true)
        }
    }

    data class Permission(
        val selectedOption: String,
        val comment: String? = null,
        val editedSpecContent: String? = null,
    ) : DaemonPromptReplyPayload {
        override val kind: String get() = "permission"
        override fun toJsonObject(): JsonObject = buildJsonObject {
            put("kind", "permission")
            put("selectedOption", selectedOption)
            comment?.let { put("comment", it) }
            editedSpecContent?.let { put("editedSpecContent", it) }
        }
    }

    data class PickOptions(
        val selectedIds: List<String>? = null,
        val cancelled: Boolean = false,
        val refresh: Boolean = false,
    ) : DaemonPromptReplyPayload {
        override val kind: String get() = "pick_options"
        override fun toJsonObject(): JsonObject = buildJsonObject {
            put("kind", "pick_options")
            if (selectedIds != null) {
                put("selectedIds", JsonArray(selectedIds.map(::JsonPrimitive)))
            }
            if (cancelled) put("cancelled", true)
            if (refresh) put("refresh", true)
        }
    }
}

@Serializable
data class DaemonRewindFileSnapshot(
    val filePath: String = "",
    val contentHash: String = "",
    val size: Long = 0,
)

@Serializable
data class DaemonRewindCreatedFile(
    val filePath: String = "",
)

@Serializable
data class DaemonRewindEvictedFile(
    val filePath: String = "",
    val reason: String = "",
)

@Serializable
data class DaemonRewindInfo(
    val availableFiles: List<DaemonRewindFileSnapshot> = emptyList(),
    val createdFiles: List<DaemonRewindCreatedFile> = emptyList(),
    val evictedFiles: List<DaemonRewindEvictedFile> = emptyList(),
)

@Serializable
data class DaemonMcpServerInfo(
    val name: String = "",
    val displayName: String? = null,
    val status: String = "disconnected",
    val source: String? = null,
    val serverType: String = "stdio",
    val isManaged: Boolean = false,
    val builtIn: Boolean = false,
    val error: String? = null,
    val toolCount: Int? = null,
    val hasAuthTokens: Boolean = false,
    val requiresAuth: Boolean = false,
    val pendingAuthUrl: String? = null,
    val pendingAuthMessage: String? = null,
    val pendingAuthState: String? = null,
)

@Serializable
data class DaemonMcpSummary(
    val total: Int = 0,
    val connected: Int = 0,
    val connecting: Int = 0,
    val failing: Int = 0,
    val needsAuth: Int = 0,
    val disabled: Int = 0,
)

@Serializable
data class DaemonMcpToolInfo(
    val name: String = "",
    val serverName: String = "",
    val isEnabled: Boolean = true,
    val description: String? = null,
    val isReadOnly: Boolean = false,
)

@Serializable
data class DaemonMcpServerAddConfig(
    val type: String = "http",
    val url: String? = null,
    val headers: Map<String, String>? = null,
    val command: String? = null,
    val args: List<String>? = null,
    val env: Map<String, String>? = null,
) {
    fun toJsonObject(): JsonObject = buildJsonObject {
        put("type", type)
        url?.let { put("url", it) }
        headers?.takeIf { it.isNotEmpty() }?.let { map ->
            put("headers", buildJsonObject {
                for ((k, v) in map) put(k, v)
            })
        }
        command?.let { put("command", it) }
        args?.let { list -> put("args", JsonArray(list.map(::JsonPrimitive))) }
        env?.takeIf { it.isNotEmpty() }?.let { map ->
            put("env", buildJsonObject {
                for ((k, v) in map) put(k, v)
            })
        }
    }
}

@Serializable
data class DaemonSkillInfo(
    val name: String = "",
    val description: String? = null,
    val location: String = "",
    val filePath: String? = null,
    val enabled: Boolean = true,
    val userInvocable: Boolean? = null,
)

@Serializable
data class DaemonSlashCommandInfo(
    val name: String = "",
    val description: String = "",
    val argumentHint: String? = null,
    val isExecutable: Boolean? = null,
)

@Serializable
data class DaemonBackgroundProcess(
    val id: String = "",
    val command: String = "",
    val startedAt: Long = 0,
    val pid: Int? = null,
)

@Serializable
data class DaemonSetupState(
    val running: Boolean = false,
    val lines: List<String> = emptyList(),
    val error: String? = null,
)

internal fun JsonObject.daemonStr(k: String): String? =
    (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.content

internal fun JsonObject.daemonBool(k: String): Boolean? =
    (this[k] as? JsonPrimitive)?.booleanOrNull

internal fun JsonObject.daemonInt(k: String): Int? =
    (this[k] as? JsonPrimitive)?.let { it.intOrNull ?: it.contentOrNull?.toDoubleOrNull()?.toInt() }

internal fun JsonObject.daemonLong(k: String): Long? =
    (this[k] as? JsonPrimitive)?.let { it.longOrNull ?: it.contentOrNull?.toDoubleOrNull()?.toLong() }

internal fun JsonObject.daemonStrings(k: String): List<String> =
    (this[k] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p !is JsonNull && p.isString }?.content }.orEmpty()
