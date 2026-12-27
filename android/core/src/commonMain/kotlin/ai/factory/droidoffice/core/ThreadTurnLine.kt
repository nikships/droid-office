package ai.factory.droidoffice.core
object ThreadTurnLine {
    fun thought(ms: Long?): String = if (ms == null) "Thought" else "Thought for ${duration(maxOf(1_000L, ms))}"
    /** What a turn that is over says, given what its clock [showed] last: up to two seconds more than the record, never a step back. */
    fun settled(label: String, showed: Long?): String {
        val at = label.lastIndexOf(" for ") + 5
        val recorded = if (at < 5) null else seconds(label.substring(at))
        if (showed == null || recorded == null || showed / 1_000 - recorded !in 1..2) return label
        return label.substring(0, at) + duration(showed)
    }
    private fun seconds(text: String): Long? = text.split(' ').sumOf { part -> (part.dropLast(1).toLongOrNull() ?: return null) * when (part.last()) { 's' -> 1L; 'm' -> 60L; 'h' -> 3_600L; else -> return null } }
    fun duration(ms: Long): String {
        val s = maxOf(0L, ms / 1000)
        if (s < 60) return "${s}s"
        val m = s / 60
        return if (m < 60) "${m}m ${s % 60}s" else "${m / 60}h ${m % 60}m"
    }
}
