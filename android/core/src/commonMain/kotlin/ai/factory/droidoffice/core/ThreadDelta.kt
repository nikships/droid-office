package ai.factory.droidoffice.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull

/** Lossless incremental page delta codec for `thread.delta` (mirroring `src/shared/thread-delta.ts`). */
object ThreadDeltaCodec {
    sealed interface RowDelta {
        data class Row(val row: ThreadRow) : RowDelta
        data class Keep(val prevIndex: Int, val count: Int = 1) : RowDelta
    }

    internal fun decodePageDelta(o: JsonObject): ServerMsg.ThreadDelta? {
        val workerId = o.str("workerId")?.takeIf { it.isNotEmpty() } ?: return null
        val request = o.str("request")?.takeIf { it.isNotEmpty() } ?: return null
        val baseRev = o.str("baseRev")?.takeIf { it.isNotEmpty() } ?: return null
        val rev = o.str("rev")?.takeIf { it.isNotEmpty() } ?: return null
        val addedEntries = (o["addedEntries"] as? JsonArray)?.mapNotNull(ThreadEntry::of).orEmpty()
        val mode = o.str("presentationMode") ?: "same"
        val rowsTail = if (mode == "patch") {
            (o["rowsTail"] as? JsonArray)?.map { el ->
                decodeRowDelta(el as? JsonObject ?: return null) ?: return null
            }.orEmpty()
        } else emptyList()
        return ServerMsg.ThreadDelta(
            workerId = workerId,
            request = request,
            before = o.long("before"),
            push = o.bool("push") == true,
            child = o.str("child")?.takeIf { it.isNotEmpty() },
            baseRev = baseRev,
            rev = rev,
            sessionId = o.str("sessionId")?.takeIf { it.isNotEmpty() },
            hasMore = o.bool("hasMore") ?: false,
            error = if ("error" in o && o["error"] !is JsonNull) o.str("error")?.takeIf { it.isNotBlank() } else null,
            dropBeforeSeq = o.long("dropBeforeSeq"),
            removedIds = o.strings("removedIds").toSet(),
            addedEntries = addedEntries,
            presentationMode = mode,
            presentationVersion = o.int("presentationVersion"),
            keepRows = o.int("keepRows") ?: 0,
            rowsTail = rowsTail,
            presentation = if (mode == "replace") ThreadPresentation.of(o["presentation"]) else null,
        )
    }

    fun applyPageDelta(prev: ServerMsg.ThreadSnapshot, delta: ServerMsg.ThreadDelta): ServerMsg.ThreadSnapshot? {
        if (prev.rev == null || prev.rev != delta.baseRev) return null
        val byId = LinkedHashMap<String, ThreadEntry>()
        for (e in prev.entries) {
            if (delta.dropBeforeSeq != null && e.seq < delta.dropBeforeSeq) continue
            if (e.id in delta.removedIds) continue
            byId[e.id] = e
        }
        for (entry in delta.addedEntries) byId[entry.id] = entry
        val entries = byId.values.sortedWith(compareBy<ThreadEntry>({ it.seq }, { it.id }))

        val presentation = when (delta.presentationMode) {
            "same" -> prev.presentation
            "none" -> null
            "replace" -> delta.presentation
            "patch" -> {
                val version = delta.presentationVersion ?: prev.presentation?.version ?: 0
                if (version != ThreadPresentation.VERSION) {
                    ThreadPresentation(version, emptyList())
                } else {
                    val prevRows = prev.presentation?.rows.orEmpty()
                    if (delta.keepRows < 0 || delta.keepRows > prevRows.size) return null
                    val rows = ArrayList<ThreadRow>(prevRows.size)
                    for (i in 0 until delta.keepRows) rows.add(prevRows[i])
                    for (op in delta.rowsTail) {
                        when (op) {
                            is RowDelta.Row -> rows.add(op.row)
                            is RowDelta.Keep -> {
                                for (k in 0 until op.count) {
                                    val r = prevRows.getOrNull(op.prevIndex + k) ?: return null
                                    rows.add(r)
                                }
                            }
                        }
                    }
                    ThreadPresentation(ThreadPresentation.VERSION, rows)
                }
            }
            else -> return null
        }

        return ServerMsg.ThreadSnapshot(
            workerId = delta.workerId,
            request = delta.request,
            before = delta.before,
            sessionId = delta.sessionId,
            entries = entries,
            hasMore = delta.hasMore,
            error = delta.error,
            presentation = presentation,
            push = delta.push,
            child = delta.child,
            rev = delta.rev,
            unchanged = false,
        )
    }

    private fun decodeRowDelta(o: JsonObject): RowDelta? = when (o.str("op")) {
        "row" -> RowDelta.Row(ThreadPresentation.row(o["row"] ?: return null) ?: return null)
        "keep" -> RowDelta.Keep(o.int("prevIndex") ?: return null, o.int("count") ?: 1)
        else -> null
    }

    private fun JsonObject.str(k: String): String? = (this[k] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
    private fun JsonObject.int(k: String): Int? = (this[k] as? JsonPrimitive)?.intOrNull
    private fun JsonObject.long(k: String): Long? = (this[k] as? JsonPrimitive)?.longOrNull
    private fun JsonObject.bool(k: String): Boolean? = (this[k] as? JsonPrimitive)?.booleanOrNull
    private fun JsonObject.strings(k: String): List<String> =
        (this[k] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.contentOrNull }.orEmpty()
}
