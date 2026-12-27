package ai.factory.droidoffice.core
import kotlinx.serialization.json.*
object ThreadView {
    const val NO_RESULT = "No result recorded in this session."
    const val NOT_LOADED = "Load earlier messages to see what this call was given and returned."
    const val IMAGE_PLACEHOLDER = "[Image attachment]"
    const val DIFF_CLAMP_LINES = 80
    private val planLine = Regex("""^\d+\.\s*\[(completed|in progress|in_progress|pending)]\s*(.*)$""")
    private val todoLine = Regex("""^\s*\d+[.)]\s*\[\s*([a-z _-]+?)\s*]\s*(.*)$""", RegexOption.IGNORE_CASE)
    private val hunkStart = Regex("""^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@""")
    private val worktreePath = Regex("""^.*?/\.droid-office/worktrees/[^/]+/(.+)$""")
    private val insideRepoInternals = Regex("""(^|/)\.(git|droid-office)(/|$)""")
    private val parentStep = Regex("""(^|/)\.\.(/|$)""")
    private val DELIVERABLE_EXTENSIONS = setOf("md", "markdown", "html", "htm", "png", "jpg", "jpeg", "gif", "webp", "svg")
    private const val STEP_LIMIT = 50
    private const val STEP_CHARS = 200
    fun deliverable(path: String): Boolean = path.trim().substringAfterLast('/').substringAfterLast('.', "").lowercase() in DELIVERABLE_EXTENSIONS
    fun numbered(change: ThreadFileChange): Boolean = change.lines.any { it.oldLine != null || it.newLine != null }
    fun targetLine(change: ThreadFileChange): Int? {
        change.lines.firstOrNull { it.newLine != null || it.oldLine != null }?.let { return it.newLine ?: it.oldLine }
        for (line in change.lines) {
            if (line.kind != DiffLineKind.Hunk) continue
            val m = hunkStart.find(line.text) ?: continue
            val new = m.groupValues[2].toInt(); val old = m.groupValues[1].toInt()
            if (new > 0) return new; if (old > 0) return old
        }
        return null
    }
    fun workspacePath(raw: String, floorDir: String?): String? {
        val norm = raw.trim().replace('\\', '/')
        if (norm.isEmpty()) return null
        val candidate = worktreePath.find(norm)?.groupValues?.get(1) ?: run {
            if (!norm.startsWith("/")) return@run norm
            val floor = floorDir?.trim()?.replace('\\', '/')?.trimEnd('/')
            if (floor.isNullOrEmpty() || !norm.startsWith("$floor/")) return null
            norm.substring(floor.length + 1)
        }
        val rel = candidate.removePrefix("./").trimEnd('/')
        if (rel.isEmpty() || rel.startsWith("/") || Regex("^[a-zA-Z]:").containsMatchIn(rel)) return null
        if (parentStep.containsMatchIn(rel) || insideRepoInternals.containsMatchIn(rel)) return null
        return rel
    }
    /** The newest plan. A finished one is stale once a later prompt is there, or [starting] says one is on its way. */
    fun latestPlan(entries: List<ThreadEntry>, starting: Boolean = false): ActivePlan? {
        var steps: List<PlanStep>? = null; var planSeq = -1L
        for (i in entries.indices.reversed()) {
            val e = entries[i]
            if (e.kind == ThreadKind.Todo) { steps = parseThreadPlan(e.text.orEmpty()); planSeq = e.seq; break }
            if (e.kind == ThreadKind.Tool && !e.error && toolLeaf(e.name) in setOf("todowrite", "todo_write", "update_plan")) {
                val rawTodos = parseObject(e.input)?.get("todos") ?: continue
                steps = parseTodoItems(rawTodos); planSeq = e.seq; break
            }
        }
        val list = steps?.takeIf { it.isNotEmpty() } ?: return null
        val done = list.count { it.done }
        val allDone = done == list.size
        val stale = allDone && (starting || entries.any { it.seq > planSeq && it.kind == ThreadKind.Text && it.role == ThreadRole.User })
        return ActivePlan(list, done, list.size, list.firstOrNull { it.active }?.text, allDone, stale)
    }
    fun fallbackPlan(todos: TodoProgress?): ActivePlan? {
        val t = todos?.takeIf { it.total > 0 && it.done in 0 until it.total } ?: return null
        val current = t.current?.trim()?.takeIf { it.isNotEmpty() }
        val steps = buildList {
            if (t.done > 0) add(PlanStep(true, false, if (t.done == 1) "1 completed item" else "${t.done} completed items"))
            if (current != null) add(PlanStep(false, true, current))
            val rem = t.total - t.done - (if (current != null) 1 else 0)
            if (rem > 0) add(PlanStep(false, false, if (rem == 1) "1 pending item" else "$rem pending items"))
        }
        return ActivePlan(steps, t.done, t.total, current, false, false)
    }
    private fun parseThreadPlan(text: String) = text.split('\n').mapNotNull { raw -> val m = planLine.matchEntire(raw.trim()) ?: return@mapNotNull null
        val st = m.groupValues[1]
        PlanStep(st == "completed", st.replace('_', ' ') == "in progress", m.groupValues[2].trim())
    }
    private fun parseTodoItems(rawTodos: JsonElement): List<PlanStep> {
        fun statusOf(raw: String?) = when (raw?.trim()?.lowercase()?.replace(Regex("[\\s-]+"), "_")) { "completed" -> "completed"; "in_progress" -> "in_progress"; else -> "pending" }
        val parsed = when {
            rawTodos is JsonArray -> rawTodos.mapNotNull { el -> val obj = el as? JsonObject ?: return@mapNotNull null
                val content = (obj["content"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim().orEmpty()
                if (content.isEmpty()) null else statusOf((obj["status"] as? JsonPrimitive)?.contentOrNull) to content
            }
            rawTodos is JsonPrimitive && rawTodos.isString -> rawTodos.content.split('\n').mapNotNull { line -> val m = todoLine.matchEntire(line) ?: return@mapNotNull null
                val content = m.groupValues[2].trim()
                if (content.isEmpty()) null else statusOf(m.groupValues[1]) to content
            }
            else -> emptyList()
        }
        return parsed.take(STEP_LIMIT).map { (st, c) -> PlanStep(st == "completed", st == "in_progress", if (c.length > STEP_CHARS) "${c.take(STEP_CHARS - 1).trimEnd()}…" else c) }
    }
    private fun parseObject(raw: String?) = raw?.takeIf { it.isNotBlank() }?.let { runCatching { Json.parseToJsonElement(it) as? JsonObject }.getOrNull() }
    private fun toolLeaf(raw: String?): String {
        val name = raw.orEmpty()
        val afterMcp = Regex("^mcp__[^_]+(?:_[^_]+)*?__(.+)$").find(name)?.groupValues?.get(1) ?: name.split(Regex("__+")).lastOrNull() ?: name
        return afterMcp.split('.', ':', '/').lastOrNull().orEmpty().lowercase()
    }
    fun outputText(entry: ThreadEntry, pictures: Boolean = true): String? {
        val output = entry.output ?: return null
        return if (!pictures || entry.images.isEmpty()) output else output.split('\n').filter { it != IMAGE_PLACEHOLDER }.joinToString("\n").trim()
    }
    fun rowOf(rows: List<ThreadRow>, entryId: String): Int = rows.indexOfFirst { it.id == entryId || entryId in it.sourceIds }
    sealed interface Detail {
        data object NotLoaded : Detail
        data class Shown(val arguments: Pair<String, String>?, val result: String, val output: String, val recorded: Boolean, val images: List<ThreadImage> = emptyList()) : Detail
    }
    fun detail(action: ThreadModelAction, entry: ThreadEntry?, pictures: Boolean = true): Detail {
        if (entry == null) return Detail.NotLoaded
        val office = action.officeTool != null
        val args = action.arguments?.let { it.label to it.text(entry.input).ifEmpty { if (office) "{}" else "" } }
        if (office && action.state == ActivityState.Working) return Detail.Shown(args, "Progress", "Waiting for a response.", false)
        return Detail.Shown(args, action.result, outputText(entry, pictures) ?: NO_RESULT, entry.output != null, if (pictures) entry.images else emptyList())
    }
    fun thought(block: ThreadBlock.Thought, entry: ThreadEntry?): String = entry?.text ?: block.preview
    object Open {
        fun action(a: ThreadModelAction, choices: Map<String, Boolean>): Boolean = choices[a.id] ?: a.open
        fun change(key: String, change: ThreadFileChange, choices: Map<String, Boolean>): Boolean = choices[key] ?: change.open ?: !change.generated
    }
}
