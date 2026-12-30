package ai.factory.droidoffice.ui.theme.artwork

import ai.factory.droidoffice.R
import ai.factory.droidoffice.ui.theme.DrawableId
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import kotlin.math.cos
import kotlin.math.pow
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

private val red = reflection(Color(0xFFFF1808))
private val white = reflection(Color(0xFFFFF5DC))
private val lime = reflection(Color(0xFFC3DC39))

// The two photos have different camera angles. Tilt the blade disc in screen
// space before rotating it, and leave the original center cap exposed.
private val blade by lazy {
    Path().apply {
        moveTo(.38f, 0f)
        cubicTo(.6f, -.08f, .82f, -.3f, .84f, -.51f)
        cubicTo(.94f, -.35f, 1f, -.15f, .99f, .07f)
        cubicTo(.82f, .22f, .56f, .28f, .32f, .21f)
        close()
    }
}
private val bladeShade = Brush.linearGradient(
    listOf(Color(0xFF17181F), Color(0xFF575863), Color(0xFF262730)),
    Offset(.3f, -.35f), Offset(.85f, .22f),
)
private val rotorRing = Stroke(.61f)
private fun DrawScope.rotor(x: Float, y: Float, radius: Float, speed: Float, squash: Float, t: Float) {
    val r = size.width * radius
    translate(x * size.width, y * size.height) {
        rotate(-43f, Offset.Zero) {
            scale(r, r * squash, Offset.Zero) {
                drawCircle(Color(0xFF08090D), .69f, Offset.Zero, alpha = .8f, style = rotorRing)
                repeat(7) { i ->
                    rotate(speed * t + i * 360f / 7f, Offset.Zero) {
                        drawPath(blade, bladeShade, alpha = .88f)
                    }
                }
            }
        }
    }
}

internal val LaunchControl = engineering(
    "launch-control", "Launch Control", "A red Tesla Roadster on the test track at dusk.",
    R.drawable.art_launch_control, R.drawable.preview_launch_control, R.drawable.art_launch_control_portrait,
    .62f, .5f, "#0b0b10", "#21151e", "#642338", "#f35a45", "#edc19a",
) { t ->
    val phone = size.height > size.width
    val wave = sin(t * 1.5707963f)
    val x = if (phone) .657f + .15f * wave else .762f + .104f * wave
    val y = if (phone) .544f - .02f * (x - .65f) else .426f + .21f * (x - .8f) * (x - .8f)
    val h = if (phone) .009f else .033f
    glint(red, x, y, .17f, h, .82f)
    glint(white, x, y, .06f, h * .21f, .9f)
    glint(red, x, if (phone) .661f else .804f, .21f, h * 2.5f, .26f + .18f * wave)
    glint(sky, .46f + .14f * sin(.785398f * t), if (phone) .517f else .386f, .075f, h * 1.9f, .33f)
}

internal val LocalInference = engineering(
    "local-inference", "Local Inference", "Four RTX 5090s in brushed silver and graphite.",
    R.drawable.art_local_inference, R.drawable.preview_local_inference, R.drawable.art_local_inference_portrait,
    .75f, .5f, "#08090c", "#171a20", "#494d56", "#d9e2ed", "#9da5b0",
) { t ->
    if (size.height > size.width) {
        rotor(.424f, .526f, .158f, 68.4f, .74f, t)
        rotor(.817f, .486f, .142f, 61.2f, .69f, t)
    } else {
        rotor(.450f, .759f, .125f, 68.4f, .78f, t)
        rotor(.790f, .618f, .114f, 61.2f, .70f, t)
    }
}

internal val DroidFoundry = engineering(
    "droid-foundry", "Droid Foundry", "Factory orange glowing through machined graphite.",
    R.drawable.art_droid_foundry, R.drawable.preview_droid_foundry, R.drawable.art_droid_foundry_portrait,
    .5f, .5f, "#101011", "#1d1c1e", "#57301e", "#ff630a", "#ffe4c1",
) { t ->
    val phone = size.height > size.width
    val cy = if (phone) .477f else .498f
    val rx = if (phone) .346f else .155f
    val ry = rx * size.width / size.height
    glint(orange, .5f, cy, rx, ry, .24f + .16f * cos(t * 3.1415927f))
    // The eight enamel spokes catch a pair of opposing highlights in succession.
    repeat(8) { i ->
        val angle = (i + .5f) * .785398f
        val strength = cos(angle - .785398f * t + .7f).pow(12)
        glint(white, .5f + rx * .8f * cos(angle), cy + ry * .8f * sin(angle), rx * .35f, ry * .35f, strength * .91f)
    }
}

internal val Monocoque = engineering(
    "monocoque", "Monocoque", "Inside a carbon Jesko Attack with a lime pinstripe.",
    R.drawable.art_monocoque, R.drawable.preview_monocoque, R.drawable.art_monocoque_portrait,
    .46f, .57f, "#06080b", "#151a1e", "#38432a", "#c3dc39", "#abb4bc",
) { t ->
    val phone = size.height > size.width
    val phase = sin(t * 1.256637f)
    val x = if (phone) .664f + .15f * phase else .546f + .137f * phase
    val bend = (x - .595f).coerceAtLeast(0f)
    val y = if (phone) .641f + .10f * (x - .5f) else .826f + .46f * (x - .5f) - 43f * bend * bend * bend
    val h = if (phone) .009f else .032f
    val point = Offset(x * size.width, y * size.height)
    rotate(14f, point) {
        glint(lime, x, y, .135f, h, .67f)
        glint(white, x, y, .052f, h * .14f, .94f)
        glint(silver, x, y + h, .067f, h * 2.1f, .32f)
    }
}

internal val FirstSilicon = engineering(
    "first-silicon", "First Silicon", "A wafer under inspection, lit in teal and violet.",
    R.drawable.art_first_silicon, R.drawable.preview_first_silicon, R.drawable.art_first_silicon_portrait,
    .3f, .6f, "#090a0d", "#17191e", "#40334f", "#86bec0", "#bda0cd",
) { t ->
    val phone = size.height > size.width
    val phase = sin(1.256637f * t)
    val x = if (phone) .51f + .24f * phase else .41f + .26f * phase
    val y = if (phone) .57f else .714f
    val h = if (phone) .061f else .176f
    rotate(if (phone) 8f else 32f, Offset(x * size.width, y * size.height)) {
        glint(teal, x, y, .1f, h, .64f)
        glint(violet, x + .062f, y, .065f, h, .61f)
        glint(white, x, y, .012f, h, .48f)
    }
    val focus = if (phone) .502f + .022f * phase else .292f + .031f * phase
    val surface = if (phone) .555f else .622f
    glint(teal, focus, surface, .075f, h * .21f, .78f)
    glint(white, focus, surface, .021f, h * .05f, 1f)
}
