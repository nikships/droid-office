package ai.factory.droidoffice.ui.worker

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.factory.droidoffice.core.DaemonMcpServerAddConfig
import ai.factory.droidoffice.core.DaemonMcpServerInfo
import ai.factory.droidoffice.core.DaemonMcpToolInfo
import ai.factory.droidoffice.core.DaemonSkillInfo
import ai.factory.droidoffice.core.OFFICE_MCP_USER_NAME
import ai.factory.droidoffice.core.ServerMsg
import ai.factory.droidoffice.core.Tags
import ai.factory.droidoffice.core.ToolCards
import ai.factory.droidoffice.session.DaemonWorkerState
import ai.factory.droidoffice.ui.components.Eyebrow
import ai.factory.droidoffice.ui.components.Spinner
import ai.factory.droidoffice.ui.components.tagged
import ai.factory.droidoffice.ui.theme.LocalOfficeType
import ai.factory.droidoffice.ui.theme.OfficeIcons
import ai.factory.droidoffice.ui.theme.Palette
import ai.factory.droidoffice.ui.theme.ThreadPalette
import ai.factory.droidoffice.ui.theme.artwork.LuminousComposerPalette

/**
 * Session MCP Servers & Skills manager ModalBottomSheet for daemon-hosted workers.
 * Styled with each theme's [LuminousComposerPalette] when an artwork theme is active, and crisp OG otherwise.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ThreadMcpSheet(
    workerId: String,
    daemonState: DaemonWorkerState,
    connected: Boolean,
    onRefreshMcp: () -> Unit,
    onRefreshSkills: () -> Unit,
    onToggleServer: (serverName: String, enabled: Boolean) -> Unit,
    onFetchTools: (serverName: String) -> Unit,
    onToggleTool: (serverName: String, toolName: String, enabled: Boolean) -> Unit,
    onAuthAction: (serverName: String, action: String, code: String?) -> Unit,
    onAddServer: (serverName: String, config: DaemonMcpServerAddConfig) -> Unit,
    onRemoveServer: (serverName: String) -> Unit,
    onToggleSkill: (skillName: String, disabled: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val luminous = Palette.artwork?.luminous
    var tab by remember(workerId) { mutableStateOf("mcp") }

    LaunchedEffect(workerId) {
        onRefreshMcp()
        onRefreshSkills()
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = luminousSheetContainer(luminous),
        shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp),
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
                .tagged(Tags.Worker.MCP_SHEET)
                .padding(horizontal = 18.dp, vertical = 6.dp)
                .padding(bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SheetTabPill(
                    label = "MCP Servers (${visibleMcpServers(daemonState.mcpServers).size})",
                    selected = tab == "mcp",
                    luminous = luminous,
                    tag = Tags.Worker.MCP_TAB_SERVERS,
                    modifier = Modifier.weight(1f),
                ) { tab = "mcp" }
                SheetTabPill(
                    label = "Skills (${daemonState.skills.size})",
                    selected = tab == "skills",
                    luminous = luminous,
                    tag = Tags.Worker.MCP_TAB_SKILLS,
                    modifier = Modifier.weight(1f),
                ) { tab = "skills" }
            }

            Column(
                Modifier
                    .fillMaxWidth()
                    .heightIn(max = 520.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (tab == "mcp") {
                    McpServersTab(
                        daemonState = daemonState,
                        luminous = luminous,
                        connected = connected,
                        onToggleServer = onToggleServer,
                        onFetchTools = onFetchTools,
                        onToggleTool = onToggleTool,
                        onAuthAction = onAuthAction,
                        onAddServer = onAddServer,
                        onRemoveServer = onRemoveServer,
                    )
                } else {
                    SkillsTab(
                        skills = daemonState.skills,
                        loading = daemonState.skillsLoading,
                        error = daemonState.skillsError,
                        luminous = luminous,
                        connected = connected,
                        onToggleSkill = onToggleSkill,
                    )
                }
            }
        }
    }
}

/** Hides the colliding user-level `droid-office` entry when a built-in session Office MCP server is present, and pins built-in first. */
private fun visibleMcpServers(servers: List<DaemonMcpServerInfo>): List<DaemonMcpServerInfo> {
    val hasBuiltInOffice = servers.any { it.builtIn || ToolCards.isOfficeMcpServer(it.name) && it.name != OFFICE_MCP_USER_NAME }
    return servers
        .filterNot { hasBuiltInOffice && !it.builtIn && it.name.equals(OFFICE_MCP_USER_NAME, ignoreCase = true) }
        .sortedWith(compareByDescending<DaemonMcpServerInfo> { it.builtIn }.thenBy { it.displayName ?: it.name })
}

@Composable
private fun SheetTabPill(
    label: String,
    selected: Boolean,
    luminous: LuminousComposerPalette?,
    tag: String,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val accent = luminous?.hi ?: Palette.Accent
    val shape = RoundedCornerShape(10.dp)
    val bg = when {
        selected && luminous != null -> accent.copy(alpha = 0.18f)
        selected -> Palette.SurfaceHigh
        luminous != null -> luminous.surface.copy(alpha = 0.55f)
        else -> ThreadPalette.SurfaceHover
    }
    val border = when {
        selected -> accent.copy(alpha = 0.6f)
        luminous != null -> luminous.hi.copy(alpha = 0.16f)
        else -> ThreadPalette.Border
    }
    Box(
        modifier
            .clip(shape)
            .background(bg)
            .border(1.dp, border, shape)
            .selectable(selected = selected, role = Role.Tab, onClick = onClick)
            .tagged(tag)
            .heightIn(min = 38.dp)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelLarge.copy(
                fontSize = 12.5.sp,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                color = if (selected) ThreadPalette.Text else ThreadPalette.TextSecondary,
            ),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun McpServersTab(
    daemonState: DaemonWorkerState,
    luminous: LuminousComposerPalette?,
    connected: Boolean,
    onToggleServer: (String, Boolean) -> Unit,
    onFetchTools: (String) -> Unit,
    onToggleTool: (String, String, Boolean) -> Unit,
    onAuthAction: (String, String, String?) -> Unit,
    onAddServer: (String, DaemonMcpServerAddConfig) -> Unit,
    onRemoveServer: (String) -> Unit,
) {
    val expanded = remember { mutableStateMapOf<String, Boolean>() }
    val authCodes = remember { mutableStateMapOf<String, String>() }
    var adding by remember { mutableStateOf(false) }
    val servers = remember(daemonState.mcpServers) { visibleMcpServers(daemonState.mcpServers) }

    if (daemonState.mcpLoading && servers.isEmpty()) {
        Row(Modifier.fillMaxWidth().padding(vertical = 20.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            Spinner(Modifier.size(16.dp), luminous?.hi ?: Palette.Accent)
            Spacer(Modifier.width(8.dp))
            Text("Loading MCP servers…", style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary))
        }
    }

    daemonState.mcpError?.let { err ->
        Text(err, style = MaterialTheme.typography.bodySmall.copy(color = Palette.Danger))
    }

    if (!daemonState.mcpLoading && servers.isEmpty()) {
        Text(
            "No MCP servers configured for this session.",
            style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary),
            modifier = Modifier.padding(vertical = 8.dp),
        )
    }

    for (server in servers) {
        val isExpanded = expanded[server.name] == true
        val tools = daemonState.mcpToolsByServer[server.name].orEmpty()
        val liveAuth = daemonState.mcpAuthByServer[server.name]
        McpServerCard(
            server = server,
            tools = tools,
            liveAuth = liveAuth,
            expanded = isExpanded,
            authCode = authCodes[server.name].orEmpty(),
            luminous = luminous,
            connected = connected,
            onToggleEnabled = { next -> onToggleServer(server.name, next) },
            onToggleExpand = {
                val next = !isExpanded
                expanded[server.name] = next
                if (next && tools.isEmpty()) onFetchTools(server.name)
            },
            onToggleTool = { toolName, enabled -> onToggleTool(server.name, toolName, enabled) },
            onAuthCodeChange = { authCodes[server.name] = it },
            onAuthAction = { action, code ->
                onAuthAction(server.name, action, code)
                if (action == "submit_code" || action == "cancel") authCodes.remove(server.name)
            },
            onRemove = { onRemoveServer(server.name) },
        )
    }

    // Add server form / button
    val addShape = RoundedCornerShape(12.dp)
    if (!adding) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(addShape)
                .luminousSurfaceCard(luminous, cornerRadius = 12.dp)
                .clickable(enabled = connected, role = Role.Button) { adding = true }
                .tagged(Tags.Worker.MCP_ADD_BUTTON)
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
        ) {
            Icon(OfficeIcons.Plus, null, Modifier.size(15.dp), tint = luminous?.hi ?: Palette.Accent)
            Spacer(Modifier.width(6.dp))
            Text("Add MCP server", style = MaterialTheme.typography.labelLarge.copy(color = ThreadPalette.Text))
        }
    } else {
        AddMcpServerForm(
            luminous = luminous,
            connected = connected,
            onSubmit = { name, config ->
                onAddServer(name, config)
                adding = false
            },
            onCancel = { adding = false },
        )
    }
}

@Composable
private fun McpServerCard(
    server: DaemonMcpServerInfo,
    tools: List<DaemonMcpToolInfo>,
    liveAuth: ServerMsg.DaemonMcpAuth?,
    expanded: Boolean,
    authCode: String,
    luminous: LuminousComposerPalette?,
    connected: Boolean,
    onToggleEnabled: (Boolean) -> Unit,
    onToggleExpand: () -> Unit,
    onToggleTool: (String, Boolean) -> Unit,
    onAuthCodeChange: (String) -> Unit,
    onAuthAction: (action: String, code: String?) -> Unit,
    onRemove: () -> Unit,
) {
    val uri = LocalUriHandler.current
    val accent = luminous?.hi ?: Palette.Accent
    val isBuiltIn = server.builtIn || ToolCards.isOfficeMcpServer(server.name)
    val label = if (isBuiltIn) "Droid Office" else (server.displayName?.takeIf { it.isNotBlank() } ?: server.name)
    val enabled = server.status != "disabled"
    val statusColor = when (server.status) {
        "connected" -> Palette.Success
        "connecting" -> Palette.Warning
        "needs_auth" -> Palette.Warning
        "failed" -> Palette.Danger
        else -> ThreadPalette.TextTertiary
    }
    val authUrl = liveAuth?.authUrl?.takeIf { it.isNotBlank() } ?: server.pendingAuthUrl?.takeIf { it.isNotBlank() }
    val authMsg = liveAuth?.message?.takeIf { it.isNotBlank() } ?: server.pendingAuthMessage?.takeIf { it.isNotBlank() }
    val needsAuth = server.status == "needs_auth" || server.requiresAuth || authUrl != null

    Column(
        Modifier
            .fillMaxWidth()
            .luminousSurfaceCard(
                luminous,
                cornerRadius = 14.dp,
                emphasized = isBuiltIn || server.status == "needs_auth" || server.status == "failed",
                accentOverride = when (server.status) {
                    "failed" -> Palette.Danger
                    "needs_auth" -> Palette.Warning
                    else -> null
                },
            )
            .tagged(Tags.Worker.mcpServer(server.name))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (server.status == "connecting") {
                Spinner(Modifier.size(12.dp), Palette.Warning)
            } else {
                Box(Modifier.size(9.dp).clip(CircleShape).background(statusColor))
            }
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        label,
                        style = MaterialTheme.typography.titleSmall.copy(color = ThreadPalette.Text),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (isBuiltIn) {
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(accent.copy(alpha = 0.16f))
                                .padding(horizontal = 6.dp, vertical = 1.dp),
                        ) {
                            Text("BUILT-IN", style = LocalOfficeType.current.eyebrow.copy(fontSize = 9.sp, color = accent))
                        }
                    }
                    Box(
                        Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .background(if (luminous != null) luminous.hi.copy(alpha = 0.12f) else ThreadPalette.SurfaceHover)
                            .padding(horizontal = 5.dp, vertical = 1.dp),
                    ) {
                        Text(
                            server.serverType.uppercase(),
                            style = LocalOfficeType.current.eyebrow.copy(
                                fontSize = 9.sp,
                                color = if (luminous != null) ThreadPalette.TextSecondary else ThreadPalette.TextTertiary,
                            ),
                        )
                    }
                }
                val meta = buildList {
                    add(server.status.replace('_', ' '))
                    server.toolCount?.let { count -> add("$count ${if (count == 1) "tool" else "tools"}") }
                }.joinToString(" · ")
                Text(meta, style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp, color = ThreadPalette.TextSecondary))
            }
            if (!isBuiltIn) {
                Box(
                    Modifier
                        .toggleable(value = enabled, enabled = connected, role = Role.Switch) { onToggleEnabled(it) }
                        .tagged(Tags.Worker.mcpServerToggle(server.name)),
                ) {
                    Switch(
                        checked = enabled,
                        onCheckedChange = null,
                        enabled = connected,
                        colors = SwitchDefaults.colors(checkedThumbColor = luminousPrimaryInk(luminous), checkedTrackColor = accent),
                    )
                }
            }
        }

        server.error?.takeIf { it.isNotBlank() }?.let { err ->
            Text(err, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = Palette.Danger))
        }

        // OAuth controls
        if (needsAuth || server.hasAuthTokens) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                authMsg?.let { msg ->
                    Text(msg, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = Palette.Warning))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (needsAuth) {
                        SmallActionChip(
                            label = if (authUrl != null) "Open auth link" else "Authenticate",
                            color = Palette.Warning,
                            enabled = connected,
                            tag = Tags.Worker.mcpAuthStart(server.name),
                        ) {
                            if (authUrl != null) {
                                runCatching { uri.openUri(authUrl) }.let {}
                            } else {
                                onAuthAction("start", null)
                            }
                        }
                    }
                    if (authUrl != null) {
                        SmallActionChip(
                            label = "Cancel auth",
                            color = ThreadPalette.TextSecondary,
                            enabled = connected,
                            tag = Tags.Worker.mcpAuthCancel(server.name),
                        ) { onAuthAction("cancel", null) }
                    }
                    if (server.hasAuthTokens) {
                        SmallActionChip(
                            label = "Clear auth",
                            color = ThreadPalette.TextSecondary,
                            enabled = connected,
                            tag = Tags.Worker.mcpAuthClear(server.name),
                        ) { onAuthAction("clear", null) }
                    }
                }
                if (authUrl != null || server.status == "needs_auth") {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        OutlinedTextField(
                            value = authCode,
                            onValueChange = onAuthCodeChange,
                            enabled = connected,
                            singleLine = true,
                            placeholder = { Text("Paste authorization code…", style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = ThreadPalette.TextTertiary)) },
                            textStyle = LocalOfficeType.current.monoBody.copy(fontSize = 12.sp, color = ThreadPalette.Text),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = accent,
                                unfocusedBorderColor = ThreadPalette.BorderStrong,
                                focusedTextColor = ThreadPalette.Text,
                                unfocusedTextColor = ThreadPalette.Text,
                            ),
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.weight(1f).tagged(Tags.Worker.mcpAuthCode(server.name)),
                        )
                        SmallActionChip(
                            label = "Submit",
                            color = accent,
                            enabled = connected && authCode.isNotBlank(),
                            tag = Tags.Worker.mcpAuthSubmit(server.name),
                        ) { onAuthAction("submit_code", authCode.trim()) }
                    }
                }
            }
        }

        // Expand tools & optional Remove row
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Row(
                Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .clickable(role = Role.Button, onClick = onToggleExpand)
                    .tagged(Tags.Worker.mcpServerExpand(server.name))
                    .padding(horizontal = 6.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon(OfficeIcons.Chevron, null, Modifier.size(12.dp).rotate(if (expanded) 90f else 0f), tint = ThreadPalette.TextSecondary)
                Text(
                    if (expanded) "Hide tools" else "Inspect tools",
                    style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = ThreadPalette.TextSecondary),
                )
            }
            if (!isBuiltIn && !server.isManaged) {
                SmallActionChip(
                    label = "Remove",
                    color = Palette.Danger,
                    enabled = connected,
                    tag = Tags.Worker.mcpRemove(server.name),
                    onClick = onRemove,
                )
            }
        }

        if (expanded) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (luminous != null) luminous.surface.copy(alpha = 0.6f) else ThreadPalette.Bg)
                    .border(1.dp, ThreadPalette.Border, RoundedCornerShape(10.dp))
                    .padding(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (tools.isEmpty()) {
                    Text(
                        "No tools reported for this server.",
                        style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = ThreadPalette.TextTertiary),
                    )
                } else {
                    for (tool in tools) {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .toggleable(value = tool.isEnabled, enabled = connected, role = Role.Switch) { next ->
                                    onToggleTool(tool.name, next)
                                }
                                .tagged(Tags.Worker.mcpTool(server.name, tool.name))
                                .padding(horizontal = 4.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Column(Modifier.weight(1f)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text(
                                        tool.name,
                                        style = LocalOfficeType.current.monoBody.copy(fontSize = 12.sp, color = ThreadPalette.Text),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    if (tool.isReadOnly) {
                                        Text(
                                            "READ-ONLY",
                                            style = LocalOfficeType.current.eyebrow.copy(fontSize = 8.5.sp, color = ThreadPalette.TextTertiary),
                                        )
                                    }
                                }
                                tool.description?.takeIf { it.isNotBlank() }?.let { desc ->
                                    Text(
                                        desc,
                                        style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp, color = ThreadPalette.TextSecondary),
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                            Switch(
                                checked = tool.isEnabled,
                                onCheckedChange = null,
                                enabled = connected,
                                colors = SwitchDefaults.colors(checkedThumbColor = luminousPrimaryInk(luminous), checkedTrackColor = accent),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SmallActionChip(
    label: String,
    color: Color,
    enabled: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(999.dp)
    Box(
        Modifier
            .clip(shape)
            .background(color.copy(alpha = if (enabled) 0.14f else 0.05f))
            .border(1.dp, color.copy(alpha = if (enabled) 0.4f else 0.15f), shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .tagged(tag)
            .padding(horizontal = 10.dp, vertical = 5.dp),
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelMedium.copy(
                fontSize = 11.5.sp,
                color = if (enabled) color else ThreadPalette.TextTertiary,
            ),
        )
    }
}

@Composable
private fun AddMcpServerForm(
    luminous: LuminousComposerPalette?,
    connected: Boolean,
    onSubmit: (String, DaemonMcpServerAddConfig) -> Unit,
    onCancel: () -> Unit,
) {
    var name by remember { mutableStateOf("") }
    var serverType by remember { mutableStateOf("http") }
    var url by remember { mutableStateOf("") }
    var command by remember { mutableStateOf("") }
    var argsText by remember { mutableStateOf("") }
    val accent = luminous?.hi ?: Palette.Accent

    Column(
        Modifier
            .fillMaxWidth()
            .luminousSurfaceCard(luminous, cornerRadius = 14.dp, emphasized = true)
            .tagged(Tags.Worker.MCP_ADD_FORM)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Eyebrow("Add MCP server")
        OutlinedTextField(
            value = name,
            onValueChange = { name = it },
            singleLine = true,
            label = { Text("Server name") },
            modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (kind in listOf("http", "sse", "stdio")) {
                val sel = serverType == kind
                Box(
                    Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(
                            when {
                                sel -> accent.copy(alpha = 0.18f)
                                luminous != null -> luminous.surface.copy(alpha = 0.55f)
                                else -> ThreadPalette.SurfaceHover
                            },
                        )
                        .border(1.dp, if (sel) accent else ThreadPalette.Border, RoundedCornerShape(8.dp))
                        .selectable(sel, role = Role.RadioButton) { serverType = kind }
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    Text(kind.uppercase(), style = LocalOfficeType.current.eyebrow.copy(color = if (sel) ThreadPalette.Text else ThreadPalette.TextSecondary))
                }
            }
        }
        if (serverType == "stdio") {
            OutlinedTextField(
                value = command,
                onValueChange = { command = it },
                singleLine = true,
                label = { Text("Command (e.g. npx)") },
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = argsText,
                onValueChange = { argsText = it },
                singleLine = true,
                label = { Text("Args (space separated)") },
                modifier = Modifier.fillMaxWidth(),
            )
        } else {
            OutlinedTextField(
                value = url,
                onValueChange = { url = it },
                singleLine = true,
                label = { Text("Server URL (https://…)") },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        val canSave = connected && name.trim().isNotEmpty() && (if (serverType == "stdio") command.trim().isNotEmpty() else url.trim().isNotEmpty())
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
            SmallActionChip("Cancel", ThreadPalette.TextSecondary, true, Tags.Worker.MCP_ADD_CANCEL, onCancel)
            SmallActionChip("Save server", accent, canSave, Tags.Worker.MCP_ADD_SUBMIT) {
                val config = if (serverType == "stdio") {
                    val args = argsText.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
                    DaemonMcpServerAddConfig(type = "stdio", command = command.trim(), args = args)
                } else {
                    DaemonMcpServerAddConfig(type = serverType, url = url.trim())
                }
                onSubmit(name.trim(), config)
            }
        }
    }
}

@Composable
private fun SkillsTab(
    skills: List<DaemonSkillInfo>,
    loading: Boolean,
    error: String?,
    luminous: LuminousComposerPalette?,
    connected: Boolean,
    onToggleSkill: (skillName: String, disabled: Boolean) -> Unit,
) {
    val accent = luminous?.hi ?: Palette.Accent
    if (loading && skills.isEmpty()) {
        Row(Modifier.fillMaxWidth().padding(vertical = 20.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            Spinner(Modifier.size(16.dp), accent)
            Spacer(Modifier.width(8.dp))
            Text("Loading skills…", style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary))
        }
        return
    }
    error?.let { err ->
        Text(err, style = MaterialTheme.typography.bodySmall.copy(color = Palette.Danger))
    }
    if (skills.isEmpty()) {
        Text(
            "No skills available in this session.",
            style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary),
            modifier = Modifier.padding(vertical = 8.dp),
        )
        return
    }
    val grouped = remember(skills) { skills.groupBy { it.location.ifBlank { "Session" } } }
    for ((location, items) in grouped) {
        Eyebrow(location, Modifier.padding(top = 4.dp))
        for (skill in items) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .luminousSurfaceCard(luminous, cornerRadius = 12.dp)
                    .toggleable(value = skill.enabled, enabled = connected, role = Role.Switch) { nextEnabled ->
                        onToggleSkill(skill.name, !nextEnabled)
                    }
                    .tagged(Tags.Worker.skillRow(skill.name))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(skill.name, style = MaterialTheme.typography.titleSmall.copy(color = ThreadPalette.Text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(4.dp))
                                .background(if (luminous != null) luminous.hi.copy(alpha = 0.12f) else ThreadPalette.SurfaceHover)
                                .padding(horizontal = 5.dp, vertical = 1.dp),
                        ) {
                            Text(
                                location.uppercase(),
                                style = LocalOfficeType.current.eyebrow.copy(
                                    fontSize = 8.5.sp,
                                    color = if (luminous != null) ThreadPalette.TextSecondary else ThreadPalette.TextTertiary,
                                ),
                            )
                        }
                    }
                    skill.description?.takeIf { it.isNotBlank() }?.let { desc ->
                        Text(
                            desc,
                            style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = ThreadPalette.TextSecondary),
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Switch(
                    checked = skill.enabled,
                    onCheckedChange = null,
                    enabled = connected,
                    colors = SwitchDefaults.colors(checkedThumbColor = luminousPrimaryInk(luminous), checkedTrackColor = accent),
                    modifier = Modifier.tagged(Tags.Worker.skillToggle(skill.name)),
                )
            }
        }
    }
}
