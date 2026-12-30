package ai.factory.droidoffice.ui.theme.artwork
import ai.factory.droidoffice.core.*
import ai.factory.droidoffice.ui.theme.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.*
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.dp
import kotlin.math.sin
internal fun artworkAnimates(systemScale: Float, composeScale: Float) = systemScale > 0f && composeScale > 0f
@Composable fun isArtworkMotionLive(): Boolean = artworkMotionEnabled() && Palette.look.motion == BackdropMotion.Live
@Composable fun ArtworkBackdrop(theme: Artwork) = ArtworkLayer {
    val look = Palette.look; val full = Modifier.fillMaxSize(); val window = LocalWindowInfo.current.containerDpSize
    val portrait = theme.phoneArt(window.height > window.width, minOf(window.width, window.height).value.toInt())
    val chrome = Glass.chrome(theme.glass, look.glass); val picture = look.wallpaper == WallpaperSource.Artwork
    val image = portrait?.image ?: theme.image; val gray = artworkGray(image)
    val readable = if (gray == null) 0f else Glass.pictureShade(theme.glass, look.glass, theme.tint.toArgb(), theme.text.toArgb(), theme.muted.toArgb(), gray)
    val shade = if (picture) maxOf(look.dim.alpha, readable) else 0f
    val focalX = portrait?.focalX ?: theme.x; val focalY = portrait?.focalY ?: theme.y
    val painter = if (picture) officePainter(image) else null
    Box(full.background(theme.bg)) {
        val wallpaper = if (painter != null && look.blur.radiusDp > 0) full.blur(look.blur.radiusDp.dp, BlurredEdgeTreatment.Rectangle) else full
        if (painter != null) Image(painter, null, wallpaper, BiasAbsoluteAlignment(focalX * 2 - 1, focalY * 2 - 1), ContentScale.Crop)
        val showStage = chrome < 1f
        val time = if (showStage && isArtworkMotionLive()) key(theme.id) { rememberInfiniteTransition("artwork").animateFloat(0f, 600f, infiniteRepeatable(tween(600_000, easing = LinearEasing)), "seconds") } else null
        // The fan blades replace part of the photo, so they must match the wallpaper blur.
        val overlay = if (theme === LocalInference) wallpaper else full
        Box(overlay.drawWithCache {
            val center = Offset(size.width * .5f, size.height * .4f); val radius = size.width * 1.2f
            val veil = Brush.radialGradient(0f to Color.Transparent, .55f to Color.Transparent, 1f to Color.Black.copy(alpha = .55f), center = center, radius = radius)
            val ambient = if (theme.stageFollowsImage && painter == null) {
                Brush.radialGradient(listOf(theme.accent, theme.accent.copy(alpha = 0f)), Offset.Zero, size.maxDimension * .6f)
            } else null
            // Expand the stage to the selected bitmap's full bounds, including the cropped edges.
            val extra = if (theme.stageFollowsImage && painter != null) {
                val source = painter.intrinsicSize
                val scaled = source * ContentScale.Crop.computeScaleFactor(source, size).scaleX
                Size(scaled.width - size.width, scaled.height - size.height)
            } else Size.Zero
            onDrawBehind {
                if (showStage) {
                    val seconds = (time?.value ?: 0f) * theme.speed
                    if (ambient != null) translate(size.width * (.5f + .32f * sin(seconds * .2f)), center.y) {
                        drawCircle(ambient, size.maxDimension * .6f, Offset.Zero, alpha = .12f)
                    }
                    else if (!theme.stageFollowsImage) theme.stage(this, seconds)
                    else inset(-extra.width * focalX, -extra.height * focalY, -extra.width * (1 - focalX), -extra.height * (1 - focalY)) {
                        theme.stage(this, seconds)
                    }
                }
                if (shade > 0f) drawRect(Color.Black, alpha = shade)
                if (radius > 0f && size.height > 0f) withTransform({ scale(1f, size.height * .9f / radius, center) }) { drawCircle(veil, radius, center) }
                drawRect(theme.tint, alpha = chrome)
            }
        })
    }
}
