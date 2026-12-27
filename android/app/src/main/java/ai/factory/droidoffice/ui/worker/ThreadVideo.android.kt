package ai.factory.droidoffice.ui.worker
import android.view.Gravity
import android.widget.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import kotlinx.coroutines.*
@Composable internal fun rememberVideoFiles(): (extension: String) -> VideoFile {
    val dir = File(LocalContext.current.cacheDir, "thread-videos")
    return { extension -> val file = File(dir, "${UUID.randomUUID()}.$extension")
        object : VideoFile {
            override val path: String = file.path
            override suspend fun append(bytes: ByteArray) = withContext(Dispatchers.IO) { dir.mkdirs(); FileOutputStream(file, true).use { it.write(bytes) } }
            override suspend fun delete() { withContext(Dispatchers.IO) { file.delete() } }
        }
    }
}
@Composable internal fun VideoPlayer(path: String, modifier: Modifier, onFailed: () -> Unit) {
    val failed by rememberUpdatedState(onFailed)
    AndroidView(
        factory = { context -> val video = VideoView(context)
            video.setMediaController(MediaController(context).apply { setAnchorView(video) })
            video.setOnPreparedListener { video.start() }
            video.setOnErrorListener { _, _, _ -> failed(); true }
            video.setVideoPath(path)
            // Filling both ways is what makes a VideoView fit the video's own shape; any other size can stretch it.
            FrameLayout(context).apply { addView(video, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER)) }
        },
        modifier = modifier,
        onRelease = { (it.getChildAt(0) as VideoView).stopPlayback() },
    )
}
