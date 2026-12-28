package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import ai.factory.droidoffice.ui.LocalGraph
import ai.factory.droidoffice.ui.components.*
import ai.factory.droidoffice.ui.theme.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.*
import androidx.compose.ui.unit.*
import androidx.compose.ui.window.Dialog
import kotlinx.coroutines.*
/** A video on this phone for as long as it is watched. */
internal interface VideoFile { val path: String; suspend fun append(bytes: ByteArray); suspend fun delete() }
/** A reply's `<video>`. It loads once it is opened, so a long Thread costs no data. */
@Composable internal fun MarkdownVideo(b: Markdown.Block.Video, style: TextStyle, onOpenPath: ((WorkspacePaths.Ref) -> Unit)?) {
    val uriHandler = LocalUriHandler.current
    val local = remember(b.src) { Markdown.localMedia(b.src)?.takeIf { it.kind == Markdown.MediaKind.Video } }
    val web = b.src.startsWith("https://", true) || b.src.startsWith("http://", true)
    // A cloud worker's files can't be opened by path, but the office serves the videos its replies embed.
    val source = LocalPictureSource.current
    var playing by remember(b.src) { mutableStateOf(false) }
    if (playing && local != null && source != null) ThreadVideoDialog(source.floor, source.worker, local.path) { playing = false }
    val open: (() -> Unit)? = when {
        local != null && onOpenPath != null -> { { onOpenPath(WorkspacePaths.Ref(local.path)) } }
        local != null && source != null -> { { playing = true } }
        web -> { { runCatching { uriHandler.openUri(b.src) } } }
        else -> null
    }
    val shape = RoundedCornerShape(4.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).border(1.dp, ThreadPalette.BorderStrong, shape).then(if (open == null) Modifier else Modifier.clickable(role = Role.Button, onClickLabel = "Play the video", onClick = open)).semantics { contentDescription = b.label }.tagged(Tags.Worker.THREAD_MD_VIDEO).heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(OfficeIcons.Play, null, tint = if (open == null) ThreadPalette.TextTertiary else ThreadPalette.Text, modifier = Modifier.size(18.dp))
        if (open == null) Text("Preview unavailable", style = style.copy(fontSize = 12.sp, color = ThreadPalette.TextTertiary))
        Text(b.label, style = style.copy(color = if (open == null) ThreadPalette.TextSecondary else ThreadPalette.Text), maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
    }
}
private sealed interface VideoState {
    data class Loading(val progress: Float) : VideoState
    data object Ready : VideoState
    data class Failed(val message: String) : VideoState
}
@Composable internal fun ThreadVideoDialog(floor: String?, worker: String, path: String, onClose: () -> Unit) {
    val connection = LocalGraph.current.connection
    val name = path.substringAfterLast('/')
    val newFile = rememberVideoFiles()
    val file = remember(path) { newFile(path.substringAfterLast('.').lowercase()) }
    var state by remember(file) { mutableStateOf<VideoState>(VideoState.Loading(0f)) }
    LaunchedEffect(file) {
        try {
            state = try { connection.threadFileVideo(floor, worker, path) { bytes, progress -> file.append(bytes); state = VideoState.Loading(progress) }.fold({ VideoState.Ready }, { VideoState.Failed(it.message ?: "Couldn’t load the video") }) } catch (cancelled: CancellationException) { throw cancelled } catch (_: Exception) { VideoState.Failed("There’s no room on this phone for the video") }
            awaitCancellation()
        } finally { withContext(NonCancellable) { file.delete() } }
    }
    Dialog(onDismissRequest = onClose, properties = workerDialogProperties()) {
        Column(Modifier.fillMaxSize().background(Color.Black).systemBarsPadding().tagged(Tags.Worker.THREAD_VIDEO_VIEWER)) {
            Row(Modifier.fillMaxWidth().padding(start = 18.dp, end = 4.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(name, style = MaterialTheme.typography.titleSmall, color = Palette.Text, maxLines = 1, overflow = TextOverflow.MiddleEllipsis, modifier = Modifier.weight(1f))
                IconButton(onClick = onClose, modifier = Modifier.tagged(Tags.Worker.THREAD_VIDEO_CLOSE)) { Icon(Icons.Filled.Close, "Close the video", tint = Palette.TextSecondary) }
            }
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                when (val s = state) {
                    is VideoState.Loading -> Row(Modifier.tagged(Tags.Worker.THREAD_VIDEO_STATUS), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) { Spinner(Modifier.size(14.dp), Palette.TextSecondary); Text("Loading video… ${(s.progress * 100).toInt()}%", style = MaterialTheme.typography.bodyMedium.copy(color = Palette.TextSecondary)) }
                    is VideoState.Failed -> Text(s.message, style = MaterialTheme.typography.bodyMedium.copy(color = Palette.TextSecondary), textAlign = TextAlign.Center, modifier = Modifier.padding(24.dp).tagged(Tags.Worker.THREAD_VIDEO_STATUS))
                    VideoState.Ready -> VideoPlayer(file.path, Modifier.fillMaxSize()) { state = VideoState.Failed("This phone can’t play $name") }
                }
            }
        }
    }
}
