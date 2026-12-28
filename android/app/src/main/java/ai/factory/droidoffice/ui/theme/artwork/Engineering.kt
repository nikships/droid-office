package ai.factory.droidoffice.ui.theme.artwork

import ai.factory.droidoffice.R
import ai.factory.droidoffice.ui.theme.DrawableId
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import kotlin.math.cos
import kotlin.math.sin

private fun engineering(
    id: String, name: String, blurb: String, image: DrawableId, preview: DrawableId, portrait: DrawableId,
    x: Float, y: Float, bg: String, tint: String, selection: String, accent: String, secondary: String,
    stage: DrawScope.(Float) -> Unit,
): Artwork {
    fun color(hex: String) = Color(0xFF000000 or hex.drop(1).toLong(16))
    val text = Color(0xFFF5F6F8)
    return Artwork(
        id, name, blurb, image, preview, x, y, color(bg), color(tint), text, Color(0xFFBFC2C9),
        color(accent), color(secondary), text, .74f, TerminalInk("#f5f6f8", accent, bg, selection),
        stage = stage, portrait = PortraitArt(portrait, .5f, .5f), stageFollowsImage = true,
        luminous = LuminousComposerPalette(color(bg), color(accent), color(secondary), text, color(secondary),
            color(selection), Color.White, Color(0xFFFF545C), Color(0xFFFF9B95)),
    )
}

// Soft reflected light in normalized wallpaper coordinates. Reuse the brush across frames.
private fun reflection(color: Color) = Brush.radialGradient(listOf(color, color.copy(alpha = 0f)), Offset.Zero, 1f)
private fun DrawScope.glint(brush: Brush, x: Float, y: Float, w: Float, h: Float, alpha: Float) {
    translate(x * size.width, y * size.height) {
        scale(w * size.width, h * size.height, Offset.Zero) {
            drawCircle(brush, 1f, Offset.Zero, alpha, blendMode = BlendMode.Screen)
        }
    }
}
private val sky = reflection(Color(0xFFEDC19A))
private val silver = reflection(Color(0xFFD9E2ED))
private val orange = reflection(Color(0xFFFF630A))
private val teal = reflection(Color(0xFF86BEC0))
private val violet = reflection(Color(0xFFBDA0CD))

internal val LaunchControl = engineering(
    "launch-control", "Launch Control", "A red Tesla Roadster on the test track at dusk.",
    R.drawable.art_launch_control, R.drawable.preview_launch_control, R.drawable.art_launch_control_portrait,
    .62f, .5f, "#0b0b10", "#21151e", "#642338", "#f35a45", "#edc19a",
) { t ->
    glint(sky, .47f + .14f * sin(.28f * t), if (size.height > size.width) .51f else .37f, .1f, .05f, .17f)
}

internal val LocalInference = engineering(
    "local-inference", "Local Inference", "Four RTX 5090s in brushed silver and graphite.",
    R.drawable.art_local_inference, R.drawable.preview_local_inference, R.drawable.art_local_inference_portrait,
    .75f, .5f, "#08090c", "#171a20", "#494d56", "#d9e2ed", "#9da5b0",
) { t ->
    val phone = size.height > size.width
    val dx = .055f * cos(t); val dy = .055f * sin(t) * size.width / size.height
    glint(silver, (if (phone) .42f else .45f) + dx, (if (phone) .53f else .76f) + dy, .065f, .065f, .11f)
    glint(silver, .79f - dx, (if (phone) .48f else .62f) - dy, .06f, .06f, .11f)
}

internal val DroidFoundry = engineering(
    "droid-foundry", "Droid Foundry", "Factory orange glowing through machined graphite.",
    R.drawable.art_droid_foundry, R.drawable.preview_droid_foundry, R.drawable.art_droid_foundry_portrait,
    .5f, .5f, "#101011", "#1d1c1e", "#57301e", "#ff630a", "#ffe4c1",
) { t -> glint(orange, .5f, .48f, if (size.height > size.width) .4f else .2f, .24f, .08f + .08f * sin(.85f * t)) }

internal val Monocoque = engineering(
    "monocoque", "Monocoque", "Inside a carbon Jesko Attack with a lime pinstripe.",
    R.drawable.art_monocoque, R.drawable.preview_monocoque, R.drawable.art_monocoque_portrait,
    .46f, .57f, "#06080b", "#151a1e", "#38432a", "#c3dc39", "#abb4bc",
) { t ->
    val position = .15f * sin(t * .15708f)
    glint(silver, .56f + position, (if (size.height > size.width) .65f else .82f) + .3f * position, .12f, .036f, .14f)
}

internal val FirstSilicon = engineering(
    "first-silicon", "First Silicon", "A wafer under inspection, lit in teal and violet.",
    R.drawable.art_first_silicon, R.drawable.preview_first_silicon, R.drawable.art_first_silicon_portrait,
    .3f, .6f, "#090a0d", "#17191e", "#40334f", "#86bec0", "#bda0cd",
) { t ->
    val x = .44f + .1f * sin(t * .32f); val y = if (size.height > size.width) .58f else .73f
    glint(teal, x, y, .08f, .1f, .14f)
    glint(violet, x + .07f, y, .08f, .1f, .14f)
}
