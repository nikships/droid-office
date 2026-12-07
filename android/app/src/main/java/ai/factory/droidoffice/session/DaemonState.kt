package ai.factory.droidoffice.session

import ai.factory.droidoffice.core.DaemonContextBreakdown
import ai.factory.droidoffice.core.DaemonMcpServerInfo
import ai.factory.droidoffice.core.DaemonMcpSummary
import ai.factory.droidoffice.core.DaemonMcpToolInfo
import ai.factory.droidoffice.core.DaemonRewindInfo
import ai.factory.droidoffice.core.DaemonSkillInfo
import ai.factory.droidoffice.core.DaemonSlashCommandInfo
import ai.factory.droidoffice.core.ServerMsg

/** Per-worker cached daemon RPC state pushed by `worker.daemon.*` server frames. */
data class DaemonWorkerState(
    val contextBreakdown: DaemonContextBreakdown? = null,
    val contextLoading: Boolean = false,
    val contextError: String? = null,
    val compacting: Boolean = false,
    val mcpServers: List<DaemonMcpServerInfo> = emptyList(),
    val mcpSummary: DaemonMcpSummary? = null,
    val mcpLoading: Boolean = false,
    val mcpError: String? = null,
    val mcpToolsByServer: Map<String, List<DaemonMcpToolInfo>> = emptyMap(),
    val mcpAuthByServer: Map<String, ServerMsg.DaemonMcpAuth> = emptyMap(),
    val skills: List<DaemonSkillInfo> = emptyList(),
    val skillsProjectAvailable: Boolean? = null,
    val skillsLoading: Boolean = false,
    val skillsError: String? = null,
    val commands: List<DaemonSlashCommandInfo> = emptyList(),
    val rewindInfoByMessage: Map<String, DaemonRewindInfo> = emptyMap(),
    val rewindInfoLoadingMessageId: String? = null,
    val rewindInfoError: String? = null,
)
