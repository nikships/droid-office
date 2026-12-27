@file:OptIn(kotlinx.cinterop.ExperimentalForeignApi::class)
package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.data.toData
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.*
import kotlinx.coroutines.*
import platform.AVFoundation.*
import platform.AVKit.AVPlayerViewController
import platform.Foundation.*
@Composable internal fun rememberVideoFiles(): (extension: String) -> VideoFile = { extension -> val target = NSTemporaryDirectory() + NSUUID().UUIDString + "." + extension
    object : VideoFile {
        override val path: String = target
        override suspend fun append(bytes: ByteArray) = withContext(Dispatchers.Default) {
            val files = NSFileManager.defaultManager
            if (!files.fileExistsAtPath(target)) check(files.createFileAtPath(target, contents = null, attributes = mapOf<Any?, Any?>(NSFileProtectionKey to NSFileProtectionComplete)))
            val handle = checkNotNull(NSFileHandle.fileHandleForWritingAtPath(target))
            try { handle.seekToEndOfFile(); check(handle.writeData(bytes.toData(), error = null)) } finally { handle.closeAndReturnError(null) }
        }
        override suspend fun delete() { withContext(Dispatchers.Default) { NSFileManager.defaultManager.removeItemAtPath(target, error = null) } }
    }
}
@Composable internal fun VideoPlayer(path: String, modifier: Modifier, onFailed: () -> Unit) {
    val failed by rememberUpdatedState(onFailed)
    val asset = remember(path) { AVURLAsset(uRL = NSURL.fileURLWithPath(path), options = null) }
    val player = remember(asset) { AVPlayer(playerItem = AVPlayerItem(asset = asset)) }
    LaunchedEffect(player) { if (withContext(Dispatchers.Default) { asset.playable }) player.play() else failed() }
    DisposableEffect(player) { onDispose { player.pause() } }
    UIKitViewController(factory = { AVPlayerViewController().apply { this.player = player } }, modifier = modifier, properties = UIKitInteropProperties(interactionMode = UIKitInteropInteractionMode.NonCooperative, isNativeAccessibilityEnabled = true))
}
