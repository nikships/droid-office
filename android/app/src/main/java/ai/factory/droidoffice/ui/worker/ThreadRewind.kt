package ai.factory.droidoffice.ui.worker

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.factory.droidoffice.core.DaemonRewindCreatedFile
import ai.factory.droidoffice.core.DaemonRewindFileSnapshot
import ai.factory.droidoffice.core.DaemonRewindInfo
import ai.factory.droidoffice.core.Tags
import ai.factory.droidoffice.core.ThreadActions
import ai.factory.droidoffice.core.ThreadTurns
import ai.factory.droidoffice.core.ToolCards
import ai.factory.droidoffice.ui.components.Eyebrow
import ai.factory.droidoffice.ui.components.Spinner
import ai.factory.droidoffice.ui.components.tagged
import ai.factory.droidoffice.ui.theme.LocalOfficeType
import ai.factory.droidoffice.ui.theme.Palette
import ai.factory.droidoffice.ui.theme.ThreadPalette

/**
 * Factory's rewind confirmation with the TUI's file-restoration choices: keep every file, restore them
 * all, or pick which of [files] (the ones changed since the message) to restore.
 */
@Composable
internal fun ThreadRewindDialog(
    text: String,
    busy: Boolean,
    error: String?,
    files: List<ThreadTurns.RewindFile> = emptyList(),
    onChoose: (restore: String, files: List<String>) -> Unit,
    onCancel: () -> Unit,
) {
    val paths = files.map { it.path }
    var picked by remember { mutableStateOf("conversation") }
    // Without files to choose from, "choose" falls back to keeping every file.
    val restore = if (picked == "choose" && files.isEmpty()) "conversation" else picked
    val wanted = remember(paths) { mutableStateListOf<String>().apply { addAll(paths) } }
    AlertDialog(
        onDismissRequest = { if (!busy) onCancel() },
        containerColor = ThreadPalette.Surface,
        titleContentColor = ThreadPalette.Text,
        textContentColor = ThreadPalette.TextSecondary,
        title = { Text("Rewind Conversation") },
        text = {
            Column(Modifier.fillMaxWidth().tagged(Tags.Worker.THREAD_REWIND)) {
                Text("Are you sure you want to rewind to this message?", style = MaterialTheme.typography.bodyMedium)
                Text(
                    ThreadActions.preview(text),
                    style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextTertiary),
                    modifier = Modifier.padding(top = 10.dp, bottom = 16.dp),
                )
                RestoreChoice(
                    selected = restore == "conversation",
                    title = "Don't restore files",
                    description = "Rewind conversation only, keep files as they are",
                    tag = Tags.Worker.THREAD_REWIND_KEEP,
                    enabled = !busy,
                ) { picked = "conversation" }
                RestoreChoice(
                    selected = restore == "files",
                    title = "Restore all files",
                    description = "Restore changed files and delete files created after this message",
                    tag = Tags.Worker.THREAD_REWIND_RESTORE,
                    enabled = !busy,
                ) { picked = "files" }
                if (files.isNotEmpty()) RestoreChoice(
                    selected = restore == "choose",
                    title = "Choose files to restore...",
                    description = "Pick which of the ${if (files.size == 1) "file" else "${files.size} files"} changed since this message to restore",
                    tag = Tags.Worker.THREAD_REWIND_CHOOSE,
                    enabled = !busy,
                ) { picked = "choose" }
                if (restore == "choose") Column(Modifier.heightIn(max = 220.dp).verticalScroll(rememberScrollState()).padding(start = 24.dp)) {
                    for (file in files) {
                        val checked = file.path in wanted
                        Row(
                            Modifier.fillMaxWidth().toggleable(checked, enabled = !busy, role = Role.Checkbox) { if (it) wanted += file.path else wanted -= file.path }
                                .tagged(Tags.Worker.rewindFile(file.shortPath)),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Checkbox(checked = checked, onCheckedChange = null, enabled = !busy)
                            Text(file.shortPath, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text), maxLines = 1, modifier = Modifier.weight(1f).padding(start = 6.dp))
                            Text(if (file.delete) "delete" else "restore", style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = ThreadPalette.TextTertiary))
                        }
                    }
                }
                if (error != null) {
                    Text(error, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Danger), modifier = Modifier.padding(top = 12.dp))
                }
            }
        },
        confirmButton = {
            val choosing = restore == "choose"
            val ready = !busy && (!choosing || wanted.isNotEmpty())
            TextButton(onClick = { onChoose(restore, if (choosing) paths.filter { it in wanted } else emptyList()) }, enabled = ready, modifier = Modifier.tagged(Tags.Worker.THREAD_REWIND_CONFIRM)) {
                Text(if (busy) "Rewinding…" else "Rewind", color = if (ready) ThreadPalette.Accent else ThreadPalette.TextTertiary)
            }
        },
        dismissButton = {
            TextButton(onClick = onCancel, enabled = !busy, modifier = Modifier.tagged(Tags.Worker.THREAD_REWIND_CANCEL)) {
                Text("Cancel", color = ThreadPalette.TextSecondary)
            }
        },
    )
}

@Composable
private fun RestoreChoice(selected: Boolean, title: String, description: String, tag: String, enabled: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .tagged(tag).padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null, enabled = enabled)
        Column(Modifier.padding(start = 8.dp)) {
            Text(title, style = MaterialTheme.typography.bodyMedium.copy(color = ThreadPalette.Text))
            Text(description, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = ThreadPalette.TextSecondary))
        }
    }
}

/**
 * Structured file-aware rewind ModalBottomSheet for daemon-hosted workers (`runtime == "daemon"`).
 * Fetches `worker.daemon.rewind_info`, lists restorable & created files with checkboxes, highlights
 * evicted files, accepts a fork title, and executes `worker.daemon.rewind`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DaemonThreadRewindSheet(
    messageId: String,
    text: String,
    info: DaemonRewindInfo?,
    loadingInfo: Boolean,
    infoError: String?,
    busy: Boolean,
    error: String?,
    connected: Boolean,
    onRewind: (
        filesToRestore: List<DaemonRewindFileSnapshot>,
        filesToDelete: List<DaemonRewindCreatedFile>,
        forkTitle: String,
    ) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val luminous = Palette.artwork?.luminous
    val accent = luminous?.hi ?: Palette.Accent
    val defaultTitle = remember(text) {
        val preview = ThreadActions.preview(text).take(48).trim()
        if (preview.isNotEmpty()) "Rewind: $preview" else "Rewound session"
    }
    var forkTitle by remember(messageId) { mutableStateOf(defaultTitle) }
    val restoreChecked = remember(messageId, info?.availableFiles) {
        mutableStateListOf<String>().apply { addAll(info?.availableFiles.orEmpty().map { it.filePath }) }
    }
    val deleteChecked = remember(messageId, info?.createdFiles) {
        mutableStateListOf<String>().apply { addAll(info?.createdFiles.orEmpty().map { it.filePath }) }
    }

    ModalBottomSheet(
        onDismissRequest = { if (!busy) onDismiss() },
        sheetState = sheetState,
        containerColor = luminousSheetContainer(luminous),
        shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp),
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .tagged(Tags.Worker.THREAD_REWIND)
                .padding(horizontal = 20.dp, vertical = 8.dp)
                .padding(bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Eyebrow("Structured rewind")
            Text("Rewind conversation to here", style = MaterialTheme.typography.titleMedium.copy(color = ThreadPalette.Text))
            Text(
                ThreadActions.preview(text),
                style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary),
            )

            OutlinedTextField(
                value = forkTitle,
                onValueChange = { forkTitle = it },
                enabled = !busy,
                singleLine = true,
                label = { Text("Fork title") },
                textStyle = MaterialTheme.typography.bodyMedium.copy(color = ThreadPalette.Text),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = accent,
                    unfocusedBorderColor = luminous?.hi?.copy(alpha = 0.22f) ?: ThreadPalette.BorderStrong,
                    focusedTextColor = ThreadPalette.Text,
                    unfocusedTextColor = ThreadPalette.Text,
                ),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth().tagged(Tags.Worker.THREAD_REWIND_TITLE),
            )

            if (loadingInfo) {
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Spinner(Modifier.size(16.dp), accent)
                    Text("Inspecting file snapshots…", style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary))
                }
            }

            infoError?.let { err ->
                Text(err, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Danger))
            }

            if (info != null) {
                if (info.availableFiles.isNotEmpty()) {
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .luminousSurfaceCard(luminous, cornerRadius = 12.dp)
                            .padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Eyebrow("Files to restore (${info.availableFiles.size})")
                        for (file in info.availableFiles) {
                            val checked = file.filePath in restoreChecked
                            val short = file.filePath.substringAfterLast('/')
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .toggleable(checked, enabled = !busy, role = Role.Checkbox) {
                                        if (it) restoreChecked += file.filePath else restoreChecked -= file.filePath
                                    }
                                    .tagged(Tags.Worker.rewindFile(short))
                                    .padding(vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(checked = checked, onCheckedChange = null, enabled = !busy)
                                Column(Modifier.weight(1f).padding(start = 6.dp)) {
                                    Text(short, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text), maxLines = 1)
                                    Text(file.filePath, style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp, color = ThreadPalette.TextTertiary), maxLines = 1)
                                }
                                Text(
                                    ToolCards.formatByteSize(file.size),
                                    style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, color = ThreadPalette.TextSecondary),
                                )
                            }
                        }
                    }
                }

                if (info.createdFiles.isNotEmpty()) {
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .luminousSurfaceCard(luminous, cornerRadius = 12.dp)
                            .padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Eyebrow("Created files to delete (${info.createdFiles.size})")
                        for (file in info.createdFiles) {
                            val checked = file.filePath in deleteChecked
                            val short = file.filePath.substringAfterLast('/')
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .toggleable(checked, enabled = !busy, role = Role.Checkbox) {
                                        if (it) deleteChecked += file.filePath else deleteChecked -= file.filePath
                                    }
                                    .tagged(Tags.Worker.rewindFile("delete:$short"))
                                    .padding(vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(checked = checked, onCheckedChange = null, enabled = !busy)
                                Text(file.filePath, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text), maxLines = 1, modifier = Modifier.weight(1f).padding(start = 6.dp))
                                Text("delete", style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp, color = ThreadPalette.Danger))
                            }
                        }
                    }
                }

                if (info.evictedFiles.isNotEmpty()) {
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .luminousSurfaceCard(luminous, cornerRadius = 12.dp, accentOverride = ThreadPalette.Warning)
                            .tagged(Tags.Worker.THREAD_REWIND_EVICTED)
                            .padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Eyebrow("Unavailable snapshots (${info.evictedFiles.size})", color = ThreadPalette.Warning)
                        for (ev in info.evictedFiles) {
                            Text(
                                "${ev.filePath} — ${ev.reason}",
                                style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp, color = ThreadPalette.TextSecondary),
                            )
                        }
                    }
                }

                if (info.availableFiles.isEmpty() && info.createdFiles.isEmpty() && info.evictedFiles.isEmpty()) {
                    Text(
                        "No tracked file changes after this message. Rewinding will fork the conversation here.",
                        style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary),
                    )
                }
            }

            error?.let { err ->
                Text(err, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Danger))
            }

            val selectedRestore = info?.availableFiles.orEmpty().filter { it.filePath in restoreChecked }
            val selectedDelete = info?.createdFiles.orEmpty().filter { it.filePath in deleteChecked }
            val hasFileActions = selectedRestore.isNotEmpty() || selectedDelete.isNotEmpty()
            val ready = connected && !busy && !loadingInfo

            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (hasFileActions) {
                    val primaryShape = RoundedCornerShape(if (luminous != null) 999.dp else 8.dp)
                    val ink = luminousPrimaryInk(luminous)
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(primaryShape)
                            .then(
                                if (ready) Modifier.background(luminousPrimaryBrush(luminous))
                                else Modifier.background(ThreadPalette.SurfaceHigh),
                            )
                            .clickable(enabled = ready, role = Role.Button) {
                                onRewind(selectedRestore, selectedDelete, forkTitle.trim().ifEmpty { defaultTitle })
                            }
                            .tagged(Tags.Worker.THREAD_REWIND_WITH_FILES)
                            .heightIn(min = 42.dp)
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.Center,
                    ) {
                        if (busy) {
                            Spinner(Modifier.size(14.dp), ink)
                            Spacer(Modifier.size(8.dp))
                        }
                        Text(
                            if (busy) "Rewinding…" else "Conversation & selected files (${selectedRestore.size + selectedDelete.size})",
                            style = MaterialTheme.typography.labelLarge.copy(
                                fontWeight = FontWeight.SemiBold,
                                color = if (ready) ink else ThreadPalette.TextTertiary,
                            ),
                        )
                    }
                }
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    TextButton(
                        onClick = onDismiss,
                        enabled = !busy,
                        modifier = Modifier.weight(1f).tagged(Tags.Worker.THREAD_REWIND_CANCEL),
                    ) {
                        Text("Cancel", color = ThreadPalette.TextSecondary)
                    }
                    TextButton(
                        onClick = { onRewind(emptyList(), emptyList(), forkTitle.trim().ifEmpty { defaultTitle }) },
                        enabled = ready,
                        modifier = Modifier.weight(1f).tagged(Tags.Worker.THREAD_REWIND_CONVO_ONLY),
                    ) {
                        Text(
                            if (busy && !hasFileActions) "Rewinding…" else "Conversation only",
                            color = if (ready) accent else ThreadPalette.TextTertiary,
                        )
                    }
                }
            }
        }
    }
}
