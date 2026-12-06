package ai.factory.droidoffice.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

// The office's WebSocket protocol (src/shared/protocol.ts), as far as the phone needs it. Every frame
// is one JSON object whose `t` names it. Parsing is lenient on purpose: unknown messages, fields and
// enum values are skipped, so a newer office keeps working with an older app.

val OfficeJson = Json {
    ignoreUnknownKeys = true
    isLenient = true
    coerceInputValues = true
    explicitNulls = false
    encodeDefaults = false
}

enum class WorkerStatus(val wire: String) {
    Starting("starting"),
    Idle("idle"),
    Working("working"),
    NeedsInput("needs_input"),
    Done("done"),
    Exited("exited"),
    Offline("offline"),
    Unknown("");

    /** Its process isn't running: it exited, or came back asleep after a restart. Resume wakes it. */
    val asleep get() = this == Exited || this == Offline

    /** In the middle of a turn: booting, working, or waiting on an answer. */
    val busy get() = this == Starting || this == Working || this == NeedsInput

    companion object {
        fun of(wire: String?): WorkerStatus = entries.firstOrNull { it.wire == wire && it != Unknown } ?: Unknown
    }
}

enum class Effort(val wire: String, val label: String) {
    Low("low", "Low"),
    Medium("medium", "Medium"),
    High("high", "High"),
    XHigh("xhigh", "X-High"),
    Max("max", "Max");

    companion object {
        fun of(wire: String?): Effort? = entries.firstOrNull { it.wire == wire }
    }
}

@Serializable
data class WorkerTask(val name: String = "", val summary: String = "", val generated: Boolean = false)

/** Its todo list from its latest TodoWrite (src/shared/protocol.ts TodoProgress): items done, of how many, and the one in progress. */
@Serializable
data class TodoProgress(val done: Int = 0, val total: Int = 0, val current: String? = null)

@Serializable
data class WorktreeRef(val path: String = "", val branch: String = "", val base: String = "", val from: String? = null, val made: String? = null)

@Serializable
data class PrRef(val number: Int = 0, val url: String = "")

/** One other floor's repository a worker works in too (src/shared/protocol.ts WorkerRepo). */
@Serializable
data class WorkerRepo(
    val floor: String = "",
    val name: String = "",
    val repo: String? = null,
    val dir: String = "",
    val path: String = "",
    val branch: String = "",
    val base: String = "",
    val from: String? = null,
    val pr: PrRef? = null,
)

/** A cloud worker's Factory computer (src/shared/factory-cloud.ts): its Droid session runs there, not in a terminal of the office's. */
@Serializable
data class CloudRef(
    val computerId: String = "",
    val computerName: String = "",
    val cwd: String? = null,
    val error: String? = null,
    val environmentId: String? = null,
    val environmentName: String? = null,
    /** The office started its computer for it, and deletes that computer when it goes home. */
    val instance: Boolean = false,
    /** Its waiting AskUser's next question, while the office holds that AskUser for it: answered with worker.answer. */
    val menu: Menu? = null,
) {
    /** What it wears on its card and header (cloudBadge): its Environment, else its computer. */
    val where: String? get() = environmentName?.ifBlank { null } ?: computerName.ifBlank { null }
}

/** A Droid CLI attached to the office's PTY over SSH (src/shared/factory-cloud.ts SshWorker). */
@Serializable
data class SshRef(
    val computerId: String = "",
    val computerName: String = "",
    val provider: String? = null,
    val cwd: String? = null,
    val remoteUser: String? = null,
    val environmentId: String? = null,
    val environmentName: String? = null,
    val instance: Boolean = false,
) {
    val where: String? get() = environmentName?.ifBlank { null } ?: computerName.ifBlank { null }
}

/** One question of an AskUser questionnaire (src/shared/protocol.ts AskedQuestion). */
@Serializable
data class AskedQuestion(val question: String = "", val topic: String? = null, val options: List<String> = emptyList(), val multiSelect: Boolean = false)

/** A pending ask: `kind` "question" carries the whole questionnaire, "permission" the tool call it is about. */
@Serializable
data class WorkerAsk(
    val kind: String = "",
    val questions: List<AskedQuestion> = emptyList(),
    val tool: String? = null,
    val command: String? = null,
    val file: String? = null,
    val risk: String? = null,
    val summary: String? = null,
    val sub: Boolean = false,
) {
    val isPermission: Boolean get() = kind == "permission" && !tool.isNullOrBlank()
}

/** A worker's team markings (src/shared/protocol.ts TeamBadge): `lead` formed the team, `member` was hired into it. */
@Serializable
data class TeamBadge(val id: String = "", val role: String = "", val leadName: String = "")

@Serializable
data class WorkerInfo(
    val id: String,
    val kind: String = "agent",
    val remote: Boolean = false,
    /** Execution runtime for local agent workers (`daemon`, `pty`, `handing_off_to_pty`, `handing_off_to_daemon`). */
    val runtime: String? = null,
    val model: String? = null,
    val effort: String? = null,
    val activeModel: String? = null,
    val activeEffort: String? = null,
    val deskId: String = "",
    val name: String = "",
    val color: String = "#8c8c8c",
    val status: String = "idle",
    val acked: Boolean = true,
    val waitingSince: Long? = null,
    val createdBy: String = "",
    val createdAt: Long = 0,
    val prompt: String? = null,
    val worktree: WorktreeRef? = null,
    val repos: List<WorkerRepo> = emptyList(),
    val pr: PrRef? = null,
    val prOpening: Boolean = false,
    val title: String? = null,
    val sessionId: String? = null,
    val exitCode: Int? = null,
    val cols: Int = 80,
    val rows: Int = 24,
    val open: Boolean = false,
    val activity: String? = null,
    /** What it waits on the owner for, from its hooks (src/shared/protocol.ts WorkerAsk). */
    val ask: WorkerAsk? = null,
    val action: String? = null,
    val task: WorkerTask? = null,
    val todos: TodoProgress? = null,
    val lastInputAt: Long? = null,
    val lead: String? = null,
    val team: TeamBadge? = null,
    val workedMs: Long? = null,
    val workingSince: Long? = null,
    val cloud: CloudRef? = null,
    /** Its interactive Droid runs on this Factory computer through the office's ordinary Raw TTY. */
    val ssh: SshRef? = null,
    /** Its worktree was deleted; the office says where its branch still is. */
    val lost: JsonObject? = null,
) {
    val state: WorkerStatus get() = WorkerStatus.of(status)
    val isShell: Boolean get() = kind == "shell"
    /** It works on a Factory computer: no terminal to show, but it takes prompts. */
    val isCloud: Boolean get() = kind == "cloud" || cloud != null
    /** It has a remote working directory but a live terminal here; Thread and local checkout actions stay off. */
    val isSsh: Boolean get() = ssh != null
    /** Hired by another worker with the Office MCP's `team_hire`. `lead` is dropped when its lead leaves; the team badge isn't. */
    val isSubagent: Boolean get() = lead != null || team?.role == "member"
    /** Local agent currently hosted by the native `droid daemon` runtime. */
    val isDaemon: Boolean get() = runtime == WorkerRuntime.DAEMON
    /** Local agent currently hosted by a live PTY terminal. */
    val isPty: Boolean get() = runtime == WorkerRuntime.PTY
    /** Local agent transitioning between native daemon and PTY runtimes. */
    val isHandingOff: Boolean get() = WorkerRuntime.isHandingOff(runtime)
}

@Serializable
data class FloorInfo(
    val id: String,
    val name: String = "",
    val repo: String? = null,
    val dir: String = "",
    val branch: String? = null,
    val palette: Int = 0,
    val local: Boolean = false,
    val home: Boolean = false,
    /** A plain folder, not a git checkout of its own. */
    val plain: Boolean = false,
    val workers: Int = 0,
    val busy: Int = 0,
    val waiting: Int = 0,
    /** For ranking Home's floor chips (core/FloorRelevance.kt): when the owner last went there. */
    val lastVisitedAt: Long? = null,
    /** When the floor last had a worker. */
    val lastWorkerAt: Long? = null,
    /** Workers ever hired there. */
    val hires: Int? = null,
)

@Serializable
data class ProjectInfo(val name: String = "", val dir: String = "", val branch: String? = null, val remote: String? = null, val forge: String = "github")

@Serializable
data class GhPull(
    val number: Int = 0,
    val title: String = "",
    val state: String = "",
    val isDraft: Boolean = false,
    val url: String = "",
    val headRefName: String = "",
    val checks: String = "none",
)

@Serializable
data class GhPulls(val items: List<GhPull> = emptyList(), val loading: Boolean = false, val error: String? = null)

@Serializable
data class Arrival(val floor: String? = null, val via: String = "", val removed: Boolean = false)

@Serializable
data class WorktreeState(
    val exists: Boolean = true,
    val dirty: Int = 0,
    val ahead: Int = 0,
    val unpushed: Int = 0,
    val error: String? = null,
)

/** A styled run of text on a terminal row: `[text, fg, bg, flags]`. */
data class Run(val text: String, val fg: Int = -1, val bg: Int = -1, val flags: Int = 0)

/** Everything on the floor this connection is on (FloorView), minus the 3D world. */
data class FloorView(
    val floor: String?,
    val project: ProjectInfo?,
    val workers: List<WorkerInfo>,
    val pulls: GhPulls,
)

/** Every desk and cloud worker on one floor, with its pull requests, for building-wide views. */
@Serializable
data class FloorRoster(
    val floor: String = "",
    val workers: List<WorkerInfo> = emptyList(),
    val pulls: List<GhPull> = emptyList(),
)

sealed interface ServerMsg {
    data class Welcome(val connection: String, val arrival: Arrival, val floors: List<FloorInfo>, val version: String, val view: FloorView, val availability: Map<String, ModelAvailability> = emptyMap(), val subscriptions: SubscriptionState? = null, val hiddenModels: Set<String> = emptySet(), val hideNativeModels: Boolean = false, val workerAnswerMultiSelect: Boolean = false, val threadActions: Boolean = false, val factory: FactoryState? = null, val missionControl: MissionControlState? = null, val building: List<FloorRoster>? = null, val labelsOn: Boolean = false) : ServerMsg
    data class ActionResult(
        val requestId: String,
        val ok: Boolean,
        val error: String?,
        val code: String? = null,
        val workerId: String? = null,
        val note: String? = null,
    ) : ServerMsg
    data class WorkerLabels(val on: Boolean) : ServerMsg
    data class HiddenModels(val ids: Set<String>, val hideNative: Boolean = false) : ServerMsg
    /** Raw Factory state, including token-limit windows; OfficeJson tolerates newer unknown fields. */
    data class Factory(val state: FactoryState) : ServerMsg
    /** Which Claude, ChatGPT and other plan models can run now. */
    data class Subscriptions(val availability: Map<String, ModelAvailability>, val state: SubscriptionState? = null) : ServerMsg
    data class FloorEnter(val arrival: Arrival, val view: FloorView) : ServerMsg
    /** A building agent or its team changed: sent to every connection, whatever floor it is on. */
    data class MissionControl(val state: MissionControlState) : ServerMsg
    /** A worker on [floor] changed, sent to every connection so building-wide views stay live. */
    data class BuildingWorker(val floor: String, val worker: WorkerInfo) : ServerMsg
    /** A worker left [floor], sent to every connection. */
    data class BuildingRemove(val floor: String, val workerId: String) : ServerMsg
    /** A floor's pull requests refreshed, sent to every connection so cross-floor PR badges stay current. */
    data class BuildingPulls(val floor: String, val pulls: List<GhPull>) : ServerMsg
    data class Floors(val floors: List<FloorInfo>) : ServerMsg
    data class WorkerUpdate(val worker: WorkerInfo) : ServerMsg
    data class WorkerRemove(val workerId: String) : ServerMsg
    data class Worktree(val workerId: String, val state: WorktreeState) : ServerMsg
    data class Screen(val workerId: String, val cols: Int, val rows: Int, val lines: Map<Int, List<Run>>, val full: Boolean, val cursor: Pair<Int, Int>) : ServerMsg
    /** A full terminal checkpoint, or text for a terminal with no live session. */
    data class TermSnapshot(val workerId: String, val event: TermEvent.Snapshot) : ServerMsg
    /** What an attached terminal's program printed since. */
    data class TermData(val workerId: String, val event: TermEvent.Data) : ServerMsg
    data class TermGeometry(val workerId: String, val event: TermEvent.Resize) : ServerMsg
    data class Toast(val text: String, val level: String, val workerId: String?) : ServerMsg
    data class Pulls(val state: GhPulls) : ServerMsg
    data class Pong(val at: Long, val now: Long) : ServerMsg
    /** `whiteboard`, `whiteboard.rendered` or `whiteboard.renderer`, read by [WhiteboardSync]. */
    data class Whiteboard(val t: String, val obj: JsonObject) : ServerMsg
    data class Pinged(val result: WbPinged) : ServerMsg
    sealed interface ThreadMsg : ServerMsg {
        val workerId: String
        val request: String
        val before: Long?
        val push: Boolean
        val child: String?
    }
    /** One page of a worker's conversation, answering the `thread.read` named by [request] or pushed while watched. */
    data class ThreadSnapshot(
        override val workerId: String,
        override val request: String,
        override val before: Long?,
        val sessionId: String?,
        val entries: List<ThreadEntry>,
        val hasMore: Boolean,
        val error: String?,
        /** How to show [entries]; null from an office that predates the presentation model. */
        val presentation: ThreadPresentation? = null,
        /** Sent unprompted while `thread.watch` is active for [workerId]. */
        override val push: Boolean = false,
        /** The subagent session this page answers, when thread.read/watch named one. */
        override val child: String? = null,
        val rev: String? = null,
        val unchanged: Boolean = false,
    ) : ThreadMsg
    /** Incremental lossless patch from [baseRev] to [rev]. */
    data class ThreadDelta(
        override val workerId: String,
        override val request: String,
        override val before: Long?,
        override val push: Boolean = false,
        override val child: String? = null,
        val baseRev: String,
        val rev: String,
        val sessionId: String?,
        val hasMore: Boolean,
        val error: String? = null,
        val dropBeforeSeq: Long? = null,
        val removedIds: Set<String> = emptySet(),
        val addedEntries: List<ThreadEntry> = emptyList(),
        val presentationMode: String = "same",
        val presentationVersion: Int? = null,
        val keepRows: Int = 0,
        val rowsTail: List<ThreadDeltaCodec.RowDelta> = emptyList(),
        val presentation: ThreadPresentation? = null,
    ) : ThreadMsg
    /** A watched local worker's live turn state; each one replaces the last by rev. */
    data class ThreadLiveUpdate(val workerId: String, val sessionId: String?, val live: ThreadLive) : ServerMsg
    /** The result of ClientMsg.rewind; text is the rewound prompt for the composer. */
    data class WorkerRewound(val workerId: String, val entryId: String, val ok: Boolean, val sessionId: String?, val text: String?, val error: String?, val note: String? = null) : ServerMsg
    /** Full daemon context breakdown returned for `worker.daemon.context`. */
    data class DaemonContext(
        val workerId: String,
        val requestId: String? = null,
        val breakdown: DaemonContextBreakdown? = null,
        val error: String? = null,
    ) : ServerMsg
    /** Result of `worker.daemon.compact`. */
    data class DaemonCompacted(
        val workerId: String,
        val requestId: String? = null,
        val ok: Boolean,
        val newSessionId: String? = null,
        val removedCount: Int? = null,
        val error: String? = null,
    ) : ServerMsg
    /** Result of `worker.daemon.rewind_info`. */
    data class DaemonRewindInfoResult(
        val workerId: String,
        val requestId: String? = null,
        val messageId: String,
        val info: DaemonRewindInfo? = null,
        val error: String? = null,
    ) : ServerMsg
    /** Result of `worker.daemon.rewind`. */
    data class DaemonRewound(
        val workerId: String,
        val requestId: String? = null,
        val messageId: String,
        val ok: Boolean,
        val newSessionId: String? = null,
        val restoredCount: Int? = null,
        val deletedCount: Int? = null,
        val failedRestoreCount: Int? = null,
        val failedDeleteCount: Int? = null,
        val error: String? = null,
    ) : ServerMsg
    /** MCP servers list & summary returned for `worker.daemon.mcp_list` or pushed live. */
    data class DaemonMcpList(
        val workerId: String,
        val requestId: String? = null,
        val servers: List<DaemonMcpServerInfo> = emptyList(),
        val summary: DaemonMcpSummary = DaemonMcpSummary(),
        val error: String? = null,
    ) : ServerMsg
    /** MCP tools list returned for `worker.daemon.mcp_tools`. */
    data class DaemonMcpTools(
        val workerId: String,
        val requestId: String? = null,
        val serverName: String? = null,
        val tools: List<DaemonMcpToolInfo> = emptyList(),
        val error: String? = null,
    ) : ServerMsg
    /** MCP OAuth state returned for `worker.daemon.mcp_auth` or pushed live. */
    data class DaemonMcpAuth(
        val workerId: String,
        val requestId: String? = null,
        val serverName: String,
        val authUrl: String? = null,
        val message: String? = null,
        val state: String? = null,
        val outcome: String? = null,
        val error: String? = null,
    ) : ServerMsg
    /** Skills list returned for `worker.daemon.skills_list`. */
    data class DaemonSkillsList(
        val workerId: String,
        val requestId: String? = null,
        val skills: List<DaemonSkillInfo> = emptyList(),
        val projectAvailable: Boolean? = null,
        val error: String? = null,
    ) : ServerMsg
    /** Slash commands list returned for `worker.daemon.commands_list`. */
    data class DaemonCommandsList(
        val workerId: String,
        val requestId: String? = null,
        val commands: List<DaemonSlashCommandInfo> = emptyList(),
        val error: String? = null,
    ) : ServerMsg
    data class Ignored(val t: String) : ServerMsg
}

object Protocol {
    /** One frame from the office, or null when it isn't JSON at all. Unknown types come back as [ServerMsg.Ignored]. */
    fun decode(text: String): ServerMsg? {
        val obj = try {
            OfficeJson.parseToJsonElement(text) as? JsonObject
        } catch (_: Exception) {
            null
        } ?: return null
        val t = obj.str("t") ?: return null
        return try {
            decode(t, obj)
        } catch (_: Exception) {
            ServerMsg.Ignored(t)
        }
    }

    private fun decode(t: String, o: JsonObject): ServerMsg = when (t) {
        "welcome" -> ServerMsg.Welcome(
            connection = o.str("connection").orEmpty(),
            arrival = o.obj("arrival")?.let { OfficeJson.decodeFromJsonElement<Arrival>(it) } ?: Arrival(),
            floors = floors(o["floors"]),
            version = o.str("version").orEmpty(),
            view = floorView(o),
            availability = Availability.parse(o["subscriptions"]),
            subscriptions = Subscriptions.parse(o["subscriptions"]),
            hiddenModels = strings(o["hiddenModels"]),
            hideNativeModels = o.bool("hideNativeModels") == true,
            workerAnswerMultiSelect = o.bool("workerAnswerMultiSelect") == true,
            threadActions = o.bool("threadActions") == true,
            factory = FactoryCloud.parse(o["factory"]),
            missionControl = MissionControl.parse(o["missionControl"]),
            building = building(o["building"]),
            labelsOn = o.obj("workerLabels")?.obj("settings")?.bool("on") == true,
        )
        "floor.enter" -> ServerMsg.FloorEnter(
            arrival = o.obj("arrival")?.let { OfficeJson.decodeFromJsonElement<Arrival>(it) } ?: Arrival(),
            view = floorView(o),
        )
        "floors" -> ServerMsg.Floors(floors(o["floors"]))
        "workerLabels" -> ServerMsg.WorkerLabels(o.obj("state")?.obj("settings")?.bool("on") == true)
        "missionControl" -> MissionControl.parse(o["state"])?.let { ServerMsg.MissionControl(it) } ?: ServerMsg.Ignored(t)
        "building.worker" -> {
            val floor = o.str("floor")?.takeIf { it.isNotBlank() } ?: return ServerMsg.Ignored(t)
            ServerMsg.BuildingWorker(floor, OfficeJson.decodeFromJsonElement(o.getValue("worker")))
        }
        "building.remove" -> {
            val floor = o.str("floor")?.takeIf { it.isNotBlank() } ?: return ServerMsg.Ignored(t)
            val id = o.str("workerId")?.takeIf { it.isNotBlank() } ?: return ServerMsg.Ignored(t)
            ServerMsg.BuildingRemove(floor, id)
        }
        "building.pulls" -> {
            val floor = o.str("floor")?.takeIf { it.isNotBlank() } ?: return ServerMsg.Ignored(t)
            ServerMsg.BuildingPulls(floor, pulls(o["pulls"]))
        }
        "models.hidden" -> ServerMsg.HiddenModels(strings(o["ids"]), o.bool("hideNative") == true)
        "factory" -> FactoryCloud.parse(o["state"])?.let { ServerMsg.Factory(it) } ?: ServerMsg.Ignored(t)
        "subscriptions" -> ServerMsg.Subscriptions(Availability.parse(o["state"]), Subscriptions.parse(o["state"]))
        "worker.update" -> ServerMsg.WorkerUpdate(OfficeJson.decodeFromJsonElement(o.getValue("worker")))
        "worker.remove" -> ServerMsg.WorkerRemove(o.str("workerId").orEmpty())
        "worker.worktree" -> ServerMsg.Worktree(o.str("workerId").orEmpty(), o.obj("state")?.let { OfficeJson.decodeFromJsonElement<WorktreeState>(it) } ?: WorktreeState())
        "screen" -> screen(o)
        "term.snapshot" -> ServerMsg.TermSnapshot(
            o.str("workerId").orEmpty(),
            TermEvent.Snapshot(
                data = o.str("data").orEmpty(),
                cols = o.int("cols") ?: 80,
                rows = o.int("rows") ?: 24,
                format = o.str("format"),
                graphics = o.str("graphics"),
                continuation = o.obj("continuation"),
            ),
        )
        "term.data" -> ServerMsg.TermData(o.str("workerId").orEmpty(), TermEvent.Data(o.str("data").orEmpty()))
        "term.geometry" -> ServerMsg.TermGeometry(o.str("workerId").orEmpty(), TermEvent.Resize(TermSize(o.int("cols") ?: 80, o.int("rows") ?: 24)))
        "toast" -> ServerMsg.Toast(o.str("text").orEmpty(), o.str("level") ?: "info", o.str("workerId"))
        "gh.pulls" -> ServerMsg.Pulls(o.obj("state")?.let { OfficeJson.decodeFromJsonElement<GhPulls>(it) } ?: GhPulls())
        "pong" -> ServerMsg.Pong(o.long("at") ?: 0, o.long("now") ?: 0)
        "whiteboard", "whiteboard.rendered", "whiteboard.renderer" -> ServerMsg.Whiteboard(t, o)
        "whiteboard.pinged" -> WbPinged.of(o)?.let { ServerMsg.Pinged(it) } ?: ServerMsg.Ignored(t)
        "thread.snapshot" -> threadSnapshot(o) ?: ServerMsg.Ignored(t)
        "thread.delta" -> ThreadDeltaCodec.decodePageDelta(o) ?: ServerMsg.Ignored(t)
        "thread.live" -> ThreadLive.of(o["live"])?.let { live -> ServerMsg.ThreadLiveUpdate(o.str("workerId").orEmpty(), o.str("sessionId"), live) } ?: ServerMsg.Ignored(t)
        "worker.rewound" -> ServerMsg.WorkerRewound(o.str("workerId").orEmpty(), o.str("entryId").orEmpty(), o.bool("ok") == true, o.str("sessionId"), o.str("text"), o.str("error"), o.str("note"))
        "worker.daemon.context" -> ServerMsg.DaemonContext(
            workerId = o.str("workerId").orEmpty(),
            requestId = o.str("requestId"),
            breakdown = o.obj("breakdown")?.let { runCatching { OfficeJson.decodeFromJsonElement<DaemonContextBreakdown>(it) }.getOrNull() },
            error = o.str("error"),
        )
        "worker.daemon.compacted" -> ServerMsg.DaemonCompacted(
            workerId = o.str("workerId").orEmpty(),
            requestId = o.str("requestId"),
            ok = o.bool("ok") == true,
            newSessionId = o.str("newSessionId"),
            removedCount = o.int("removedCount"),
            error = o.str("error"),
        )
        "worker.daemon.rewind_info" -> ServerMsg.DaemonRewindInfoResult(
            workerId = o.str("workerId").orEmpty(),
            requestId = o.str("requestId"),
            messageId = o.str("messageId").orEmpty(),
            info = o.obj("info")?.let { runCatching { OfficeJson.decodeFromJsonElement<DaemonRewindInfo>(it) }.getOrNull() },
            error = o.str("error"),
        )
        "worker.daemon.rewound" -> ServerMsg.DaemonRewound(
            workerId = o.str("workerId").orEmpty(),
            requestId = o.str("requestId"),
            messageId = o.str("messageId").orEmpty(),
            ok = o.bool("ok") == true,
            newSessionId = o.str("newSessionId"),
            restoredCount = o.int("restoredCount"),
            deletedCount = o.int("deletedCount"),
            failedRestoreCount = o.int("failedRestoreCount"),
            failedDeleteCount = o.int("failedDeleteCount"),
            error = o.str("error"),
        )
        "worker.daemon.mcp_list" -> ServerMsg.DaemonMcpList(
            workerId = o.str("workerId").orEmpty(),
            requestId = o.str("requestId"),
            servers = (o["servers"] as? JsonArray)?.mapNotNull { runCatching { OfficeJson.decodeFromJsonElement<DaemonMcpServerInfo>(it) }.getOrNull() }.orEmpty(),
            summary = o.obj("summary")?.let { runCatching { OfficeJson.decodeFromJsonElement<DaemonMcpSummary>(it) }.getOrNull() } ?: DaemonMcpSummary(),
            error = o.str("error"),
        )
        "worker.daemon.mcp_tools" -> ServerMsg.DaemonMcpTools(
            workerId = o.str("workerId").orEmpty(),
            requestId = o.str("requestId"),
            serverName = o.str("serverName"),
            tools = (o["tools"] as? JsonArray)?.mapNotNull { runCatching { OfficeJson.decodeFromJsonElement<DaemonMcpToolInfo>(it) }.getOrNull() }.orEmpty(),
            error = o.str("error"),
        )
        "worker.daemon.mcp_auth" -> ServerMsg.DaemonMcpAuth(
            workerId = o.str("workerId").orEmpty(),
            requestId = o.str("requestId"),
            serverName = o.str("serverName").orEmpty(),
            authUrl = o.str("authUrl"),
            message = o.str("message"),
            state = o.str("state"),
            outcome = o.str("outcome"),
            error = o.str("error"),
        )
        "worker.daemon.skills_list" -> ServerMsg.DaemonSkillsList(
            workerId = o.str("workerId").orEmpty(),
            requestId = o.str("requestId"),
            skills = (o["skills"] as? JsonArray)?.mapNotNull { runCatching { OfficeJson.decodeFromJsonElement<DaemonSkillInfo>(it) }.getOrNull() }.orEmpty(),
            projectAvailable = o.bool("projectAvailable"),
            error = o.str("error"),
        )
        "worker.daemon.commands_list" -> ServerMsg.DaemonCommandsList(
            workerId = o.str("workerId").orEmpty(),
            requestId = o.str("requestId"),
            commands = (o["commands"] as? JsonArray)?.mapNotNull { runCatching { OfficeJson.decodeFromJsonElement<DaemonSlashCommandInfo>(it) }.getOrNull() }.orEmpty(),
            error = o.str("error"),
        )
        "action.result" -> ServerMsg.ActionResult(
            requestId = o.str("requestId").orEmpty(),
            ok = o.bool("ok") == true,
            error = o.str("error"),
            code = o.str("code"),
            workerId = o.str("workerId"),
            note = o.str("note"),
        )
        else -> ServerMsg.Ignored(t)
    }

    private fun strings(e: JsonElement?): Set<String> =
        (e as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { value -> value.isString }?.contentOrNull }?.toSet().orEmpty()

    private fun floors(e: JsonElement?): List<FloorInfo> =
        (e as? JsonArray)?.mapNotNull { runCatching { OfficeJson.decodeFromJsonElement<FloorInfo>(it) }.getOrNull() }.orEmpty()

    private fun workers(e: JsonElement?): List<WorkerInfo> =
        (e as? JsonArray)?.mapNotNull { runCatching { OfficeJson.decodeFromJsonElement<WorkerInfo>(it) }.getOrNull() }.orEmpty()

    private fun pulls(e: JsonElement?): List<GhPull> =
        (e as? JsonArray)?.mapNotNull { runCatching { OfficeJson.decodeFromJsonElement<GhPull>(it) }.getOrNull() }.orEmpty()

    private fun building(e: JsonElement?): List<FloorRoster>? =
        (e as? JsonArray)?.mapNotNull { entry ->
            val o = entry as? JsonObject ?: return@mapNotNull null
            val floor = o.str("floor")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            FloorRoster(floor = floor, workers = workers(o["workers"]), pulls = pulls(o["pulls"]))
        }

    private fun floorView(o: JsonObject) = FloorView(
        floor = o.str("floor"),
        project = o.obj("project")?.let { runCatching { OfficeJson.decodeFromJsonElement<ProjectInfo>(it) }.getOrNull() },
        workers = workers(o["workers"]),
        pulls = o.obj("pulls")?.let { runCatching { OfficeJson.decodeFromJsonElement<GhPulls>(it) }.getOrNull() } ?: GhPulls(),
    )

    private fun screen(o: JsonObject): ServerMsg.Screen {
        val lines = HashMap<Int, List<Run>>()
        o.obj("lines")?.forEach { (key, value) ->
            val row = key.toIntOrNull() ?: return@forEach
            lines[row] = (value as? JsonArray)?.mapNotNull(::run).orEmpty()
        }
        val cursor = (o["cursor"] as? JsonArray)?.let { (it.getOrNull(0)?.int() ?: 0) to (it.getOrNull(1)?.int() ?: 0) } ?: (0 to 0)
        return ServerMsg.Screen(
            workerId = o.str("workerId").orEmpty(),
            cols = o.int("cols") ?: 80,
            rows = o.int("rows") ?: 24,
            lines = lines,
            full = o.bool("full") ?: false,
            cursor = cursor,
        )
    }

    /** A page without the worker or request it answers can't be matched to anything, so it's dropped. */
    private fun threadSnapshot(o: JsonObject): ServerMsg.ThreadSnapshot? {
        val workerId = o.str("workerId")?.takeIf { it.isNotEmpty() } ?: return null
        val request = o.str("request")?.takeIf { it.isNotEmpty() } ?: return null
        return ServerMsg.ThreadSnapshot(
            workerId = workerId,
            request = request,
            before = o.long("before") ?: (o["before"] as? JsonPrimitive)?.contentOrNull?.toDoubleOrNull()?.toLong(),
            sessionId = o.str("sessionId")?.takeIf { it.isNotEmpty() },
            child = o.str("child")?.takeIf { it.isNotEmpty() },
            entries = (o["entries"] as? JsonArray)?.mapNotNull(ThreadEntry::of).orEmpty(),
            hasMore = o.bool("hasMore") ?: false,
            error = o.str("error")?.takeIf { it.isNotBlank() },
            presentation = ThreadPresentation.of(o["presentation"]),
            push = o.bool("push") == true,
            rev = o.str("rev")?.takeIf { it.isNotEmpty() },
            unchanged = o.bool("unchanged") == true,
        )
    }

    fun run(e: JsonElement): Run? {
        val a = e as? JsonArray ?: return null
        val text = (a.getOrNull(0) as? JsonPrimitive)?.contentOrNull ?: return null
        return Run(text, a.getOrNull(1)?.int() ?: -1, a.getOrNull(2)?.int() ?: -1, a.getOrNull(3)?.int() ?: 0)
    }

    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.content
    private fun JsonObject.obj(k: String) = this[k] as? JsonObject
    private fun JsonObject.int(k: String) = this[k]?.int()
    private fun JsonObject.long(k: String) = (this[k] as? JsonPrimitive)?.longOrNull
    private fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull
    private fun JsonElement.int(): Int? = (this as? JsonPrimitive)?.let { it.intOrNull ?: it.contentOrNull?.toDoubleOrNull()?.toInt() }
}

/** What the phone sends (ClientMsg). Optional fields are left out rather than sent as null. */
object ClientMsg {
    /** A guarded answer. Screen metadata, not enriched display labels, is sent back unchanged. */
    fun workerAnswer(workerId: String, menu: Menu, requestId: String, floor: String?, choice: Int? = null, choices: List<Int>? = null, text: String? = null): String {
        require(QuestionAnswers.valid(menu, choice, choices, text))
        return obj("worker.answer") {
            put("workerId", workerId)
            put("menu", OfficeJson.encodeToJsonElement(Menu.serializer(), menu).let { value ->
                JsonObject(value.jsonObject + ("freeText" to JsonPrimitive(menu.freeText)))
            })
            put("requestId", requestId)
            floor?.let { put("requestFloor", it) }
            choice?.let { put("choice", it) }
            choices?.let { put("choices", JsonArray(it.map(::JsonPrimitive))) }
            text?.let { put("text", it) }
        }
    }
    /**
     * With [cloud], an agent is hired on a Factory computer instead of this machine: no worktree there.
     * [repos] are other floors an agent in its own worktree works in too (WorkerInfo.repos on the office).
     */
    fun spawn(deskId: String, prompt: String?, worktree: Boolean, kind: String, model: String?, effort: String?, cloud: CloudHire? = null, repos: List<String> = emptyList(), ssh: Boolean = false): String = obj("worker.spawn") {
        val inCloud = cloud != null && kind == "agent"
        require(!ssh || inCloud) { "SSH spawn requires kind == \"agent\" and a Factory target" }
        put("deskId", deskId)
        if (!prompt.isNullOrBlank()) put("prompt", prompt)
        put("worktree", worktree && !inCloud)
        if (kind == "agent" && worktree && !inCloud && repos.isNotEmpty()) put("repos", JsonArray(repos.distinct().map(::JsonPrimitive)))
        put("kind", kind)
        if (kind == "agent" && model != null) put("model", model)
        if (kind == "agent" && effort != null) put("effort", effort)
        if (inCloud) put(if (ssh) "ssh" else "cloud", buildJsonObject {
            cloud.computerId?.let { put("computerId", it) }
            cloud.environmentId?.let { put("environmentId", it) }
            cloud.cwd?.let { put("cwd", it) }
        })
    }

    /** Stops the turn a worker is in: an interrupt of a cloud worker's Factory session, Escape in a local agent's terminal. */
    fun interrupt(workerId: String) = if (workerId == ORCHESTRATOR_ID) orchestratorInterrupt() else obj("worker.interrupt") { put("workerId", workerId) }

    /**
     * With [queue], an agent gets the prompt with Ctrl+Enter, so Droid queues it behind its current turn.
     * The Orchestrator takes its prompts as `orchestrator.prompt`, which also starts its session.
     */
    fun prompt(workerId: String, prompt: String, images: List<String> = emptyList(), queue: Boolean = false): String =
        if (workerId == ORCHESTRATOR_ID) orchestratorPrompt(prompt, images, queue) else obj("worker.prompt") {
            put("workerId", workerId)
            put("prompt", prompt)
            if (images.isNotEmpty()) put("images", JsonArray(images.map { JsonPrimitive(it) }))
            if (queue) put("queue", true)
        }

    /** Starts or steers the Orchestrator; [queue] holds it for after the current turn. */
    fun orchestratorPrompt(prompt: String, images: List<String> = emptyList(), queue: Boolean = false) = obj("orchestrator.prompt") {
        put("prompt", prompt)
        if (images.isNotEmpty()) put("images", JsonArray(images.map { JsonPrimitive(it) }))
        if (queue) put("queue", true)
    }

    fun orchestratorInterrupt() = obj("orchestrator.interrupt") {}

    /** Ends its conversation: the next prompt starts a fresh session. Its team stays its team. */
    fun orchestratorReset() = obj("orchestrator.reset") {}

    fun orchestratorSet(settings: OrchestratorSettings) = obj("orchestrator.set") {
        put("settings", buildJsonObject {
            put("on", settings.on)
            settings.model?.let { put("model", it) }
            settings.effort?.let { put("effort", it) }
        })
    }

    fun termInput(workerId: String, data: String) = obj("term.input") {
        put("workerId", workerId)
        put("data", data)
    }

    fun termResize(workerId: String, cols: Int, rows: Int) = obj("term.resize") {
        put("workerId", workerId)
        put("cols", cols)
        put("rows", rows)
    }

    /** The latest page of a worker's conversation, or the page before seq [before]; [request] comes back on the answer. */
    fun threadRead(workerId: String, request: String, before: Long? = null, child: String? = null, have: String? = null) = obj("thread.read") {
        put("workerId", workerId)
        put("request", request)
        if (before != null) put("before", before)
        child?.let { put("child", it) }
        if (before == null) have?.let { put("have", it) }
    }

    /** Subscribes ([on] true) or unsubscribes ([on] false) to snapshots and live state, optionally for one subagent. */
    fun threadWatch(workerId: String, on: Boolean, child: String? = null, have: String? = null) = obj("thread.watch") {
        put("workerId", workerId)
        put("on", on)
        child?.let { put("child", it) }
        if (on) have?.let { put("have", it) }
    }

    /** Send now, remove, or clear Droid's pending messages; index is 1-based when one item is chosen. */
    fun queueAction(workerId: String, action: String, index: Int? = null, group: String? = null, text: String? = null, requestId: String? = null) = obj("worker.queue") {
        require(action == "promote" || action == "delete" || action == "clear")
        put("workerId", workerId)
        put("action", action)
        index?.let { put("index", it) }
        group?.let { put("group", it) }
        text?.let { put("text", it) }
        requestId?.let { put("requestId", it) }
    }

    /**
     * Rewind before a user ThreadEntry: [restore] is `conversation` (keep every file), `files` (restore
     * them all) or `choose` (restore only [files], as Droid's "Choose files to restore..." picks them).
     */
    fun rewind(workerId: String, entryId: String, restore: String, files: List<String> = emptyList()) = obj("worker.rewind") {
        require(restore == "conversation" || restore == "files" || restore == "choose")
        put("workerId", workerId)
        put("entryId", entryId)
        put("restore", restore)
        if (restore == "choose") put("files", JsonArray(files.map { JsonPrimitive(it) }))
    }


    /** Closes Droid's side chat (/btw) when the terminal shows it. */
    fun closeSide(workerId: String) = obj("worker.side") {
        put("workerId", workerId)
        put("close", true)
    }

    /** Legacy PTY setting change (`effort` or `model`) driven through Droid's TUI. */
    fun workerSetting(workerId: String, setting: String, value: String, effort: String? = null, requestId: String? = null) = obj("worker.setting") {
        require(setting == "effort" || setting == "model")
        put("workerId", workerId)
        put("setting", setting)
        put("value", value)
        effort?.let { put("effort", it) }
        requestId?.let { put("requestId", it) }
    }

    /** Live bidirectional runtime handoff between native `droid daemon` and interactive PTY. */
    fun workerHandoff(workerId: String, to: String, interrupt: Boolean = false, requestId: String? = null) = obj("worker.handoff") {
        require(to == WorkerRuntime.PTY || to == WorkerRuntime.DAEMON)
        put("workerId", workerId)
        put("to", to)
        if (interrupt) put("interrupt", true)
        requestId?.let { put("requestId", it) }
    }

    /** Instant daemon session settings update (model, reasoning effort, Auto/Spec interaction mode). */
    fun workerDaemonSettings(
        workerId: String,
        modelId: String? = null,
        reasoningEffort: String? = null,
        interactionMode: String? = null,
        requestId: String? = null,
    ) = obj("worker.daemon.settings") {
        put("workerId", workerId)
        modelId?.let { put("modelId", it) }
        reasoningEffort?.let { put("reasoningEffort", it) }
        interactionMode?.let { put("interactionMode", it) }
        requestId?.let { put("requestId", it) }
    }

    /** Structured reply to a pending daemon interactive prompt (`ask_user`, `permission`, `pick_options`). */
    fun workerDaemonPromptReply(
        workerId: String,
        promptRequestId: String,
        kind: String,
        payload: DaemonPromptReplyPayload,
        requestId: String? = null,
    ) = obj("worker.daemon.prompt_reply") {
        require(kind == "ask_user" || kind == "permission" || kind == "pick_options")
        put("workerId", workerId)
        put("promptRequestId", promptRequestId)
        put("kind", kind)
        put("payload", payload.toJsonObject())
        requestId?.let { put("requestId", it) }
    }

    /** Resolve a queued/steering daemon message (`steer`, `queue`, or `delete`). */
    fun workerDaemonQueue(
        workerId: String,
        queueRequestId: String,
        action: String,
        requestId: String? = null,
    ) = obj("worker.daemon.queue") {
        require(action == "steer" || action == "queue" || action == "delete")
        put("workerId", workerId)
        put("queueRequestId", queueRequestId)
        put("action", action)
        requestId?.let { put("requestId", it) }
    }

    /** Fetch full token breakdown by category, MCP servers, skills, and droids. */
    fun workerDaemonContext(workerId: String, requestId: String? = null) = obj("worker.daemon.context") {
        put("workerId", workerId)
        requestId?.let { put("requestId", it) }
    }

    /** Compact the daemon session, optionally with custom summary instructions. */
    fun workerDaemonCompact(workerId: String, customInstructions: String? = null, requestId: String? = null) = obj("worker.daemon.compact") {
        put("workerId", workerId)
        customInstructions?.trim()?.takeIf { it.isNotEmpty() }?.let { put("customInstructions", it) }
        requestId?.let { put("requestId", it) }
    }

    /** Inspect restorable/created/evicted files for a structured daemon rewind. */
    fun workerDaemonRewindInfo(workerId: String, messageId: String, requestId: String? = null) = obj("worker.daemon.rewind_info") {
        put("workerId", workerId)
        put("messageId", messageId)
        requestId?.let { put("requestId", it) }
    }

    /** Execute a structured daemon rewind with selected files and fork title. */
    fun workerDaemonRewind(
        workerId: String,
        messageId: String,
        filesToRestore: List<DaemonRewindFileSnapshot>,
        filesToDelete: List<DaemonRewindCreatedFile>,
        forkTitle: String,
        requestId: String? = null,
    ) = obj("worker.daemon.rewind") {
        put("workerId", workerId)
        put("messageId", messageId)
        put("filesToRestore", JsonArray(filesToRestore.map { f ->
            buildJsonObject {
                put("filePath", f.filePath)
                put("contentHash", f.contentHash)
                put("size", f.size)
            }
        }))
        put("filesToDelete", JsonArray(filesToDelete.map { f ->
            buildJsonObject { put("filePath", f.filePath) }
        }))
        put("forkTitle", forkTitle)
        requestId?.let { put("requestId", it) }
    }

    /** List MCP servers attached to this daemon session. */
    fun workerDaemonMcpList(workerId: String, requestId: String? = null) = obj("worker.daemon.mcp_list") {
        put("workerId", workerId)
        requestId?.let { put("requestId", it) }
    }

    /** Enable or disable an MCP server on this daemon session. */
    fun workerDaemonMcpToggle(workerId: String, serverName: String, enabled: Boolean, requestId: String? = null) = obj("worker.daemon.mcp_toggle") {
        put("workerId", workerId)
        put("serverName", serverName)
        put("enabled", enabled)
        requestId?.let { put("requestId", it) }
    }

    /** List tools exposed by MCP server(s). */
    fun workerDaemonMcpTools(workerId: String, serverName: String? = null, requestId: String? = null) = obj("worker.daemon.mcp_tools") {
        put("workerId", workerId)
        serverName?.let { put("serverName", it) }
        requestId?.let { put("requestId", it) }
    }

    /** Enable or disable a specific MCP tool. */
    fun workerDaemonMcpToolToggle(
        workerId: String,
        serverName: String,
        toolName: String,
        enabled: Boolean,
        requestId: String? = null,
    ) = obj("worker.daemon.mcp_tool_toggle") {
        put("workerId", workerId)
        put("serverName", serverName)
        put("toolName", toolName)
        put("enabled", enabled)
        requestId?.let { put("requestId", it) }
    }

    /** Manage OAuth authentication for an MCP server (`start`, `submit_code`, `cancel`, `clear`). */
    fun workerDaemonMcpAuth(
        workerId: String,
        serverName: String,
        action: String,
        code: String? = null,
        requestId: String? = null,
    ) = obj("worker.daemon.mcp_auth") {
        require(action == "start" || action == "submit_code" || action == "cancel" || action == "clear")
        put("workerId", workerId)
        put("serverName", serverName)
        put("action", action)
        code?.let { put("code", it) }
        requestId?.let { put("requestId", it) }
    }

    /** Add or remove an MCP server on this daemon session (`add` or `remove`). */
    fun workerDaemonMcpManage(
        workerId: String,
        action: String,
        serverName: String,
        config: DaemonMcpServerAddConfig? = null,
        requestId: String? = null,
    ) = obj("worker.daemon.mcp_manage") {
        require(action == "add" || action == "remove")
        put("workerId", workerId)
        put("action", action)
        put("serverName", serverName)
        config?.let { put("config", it.toJsonObject()) }
        requestId?.let { put("requestId", it) }
    }

    /** List skills visible to this daemon session. */
    fun workerDaemonSkillsList(workerId: String, requestId: String? = null) = obj("worker.daemon.skills_list") {
        put("workerId", workerId)
        requestId?.let { put("requestId", it) }
    }

    /** Enable or disable a skill for this daemon session. */
    fun workerDaemonSkillToggle(workerId: String, skillName: String, disabled: Boolean, requestId: String? = null) = obj("worker.daemon.skill_toggle") {
        put("workerId", workerId)
        put("skillName", skillName)
        put("disabled", disabled)
        requestId?.let { put("requestId", it) }
    }

    /** List executable slash commands for composer autocomplete. */
    fun workerDaemonCommandsList(workerId: String, requestId: String? = null) = obj("worker.daemon.commands_list") {
        put("workerId", workerId)
        requestId?.let { put("requestId", it) }
    }

    /** Rename the daemon session. */
    fun workerDaemonRename(workerId: String, title: String, requestId: String? = null) = obj("worker.daemon.rename") {
        put("workerId", workerId)
        put("title", title)
        requestId?.let { put("requestId", it) }
    }

    /** Terminate a background shell process running under the daemon session. */
    fun workerDaemonKillBg(workerId: String, processId: String, requestId: String? = null) = obj("worker.daemon.kill_bg") {
        put("workerId", workerId)
        put("processId", processId)
        requestId?.let { put("requestId", it) }
    }

    /** Retry a failed worktree setup command on a daemon-first worker. */
    fun workerDaemonRetrySetup(workerId: String, requestId: String? = null) = obj("worker.daemon.retry_setup") {
        put("workerId", workerId)
        requestId?.let { put("requestId", it) }
    }

    fun attach(workerId: String, stream: Boolean = true) = obj("worker.attach") {
        put("workerId", workerId)
        if (!stream) put("stream", false)
    }
    fun detach(workerId: String) = obj("worker.detach") { put("workerId", workerId) }
    fun resume(workerId: String) = obj("worker.resume") { put("workerId", workerId) }
    fun pr(workerId: String) = obj("worker.pr") { put("workerId", workerId) }
    fun worktree(workerId: String) = obj("worker.worktree") { put("workerId", workerId) }

    fun fork(workerId: String, prompt: String?, requestId: String, floor: String?) = obj("worker.fork") {
        put("workerId", workerId)
        prompt?.trim()?.takeIf { it.isNotEmpty() }?.let { put("prompt", it) }
        put("requestId", requestId)
        floor?.let { put("requestFloor", it) }
    }

    /** [deleteSession]: a cloud worker's Factory session is deleted too, not just left on the account. */
    fun kill(workerId: String, cleanup: String?, deleteSession: Boolean = false, requestId: String? = null, floor: String? = null) = obj("worker.kill") {
        put("workerId", workerId)
        if (cleanup != null) put("cleanup", cleanup)
        if (deleteSession) put("deleteSession", true)
        requestId?.let { put("requestId", it) }
        floor?.let { put("requestFloor", it) }
    }

    fun floorGo(floor: String) = obj("floor.go") { put("floor", floor) }
    fun floorReorder(floor: String, before: String?) = obj("floor.reorder") {
        put("floor", floor)
        put("before", before?.let(::JsonPrimitive) ?: JsonNull)
    }
    fun ping(at: Long) = obj("ping") { put("at", at) }

    private inline fun obj(t: String, crossinline body: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit): String =
        buildJsonObject {
            put("t", t)
            body()
        }.toString()
}

/** Keys a TUI understands, as the bytes `term.input` types. */
object Keys {
    const val ENTER = "\r"
    const val ESC = "\u001b"
    const val TAB = "\t"
    const val SHIFT_TAB = "\u001b[Z"
    const val CTRL_C = "\u0003"
    const val CTRL_D = "\u0004"
    const val CTRL_X = "\u0018"
    const val BACKSPACE = "\u007f"
    const val UP = "\u001b[A"
    const val DOWN = "\u001b[B"
    const val RIGHT = "\u001b[C"
    const val LEFT = "\u001b[D"
    const val OPT_UP = "\u001b[1;3A"
    const val OPT_DOWN = "\u001b[1;3B"
}
