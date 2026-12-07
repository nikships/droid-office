package ai.factory.droidoffice.ui.worker

import ai.factory.droidoffice.ui.theme.artwork.LuminousComposerPalette
import ai.factory.droidoffice.ui.theme.artwork.isArtworkMotionLive
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Conversation cadence states for the Luminous ThreadView composer (mirrors web data-lumen-state). */
internal enum class LuminousCadence {
    Idle,
    Focused,
    Thinking,
    Ready,
}

/** WCAG contrast ratio between two opaque Compose colors (1..21). */
internal fun luminousContrastRatio(a: Color, b: Color): Float {
    val la = a.luminance()
    val lb = b.luminance()
    return (maxOf(la, lb) + 0.05f) / (minOf(la, lb) + 0.05f)
}

/** Best readable ink (white or the composer's dark surface) on a luminous accent fill. */
internal fun luminousContrastInk(surface: Color, fill: Color): Color =
    if (luminousContrastRatio(Color.White, fill) >= luminousContrastRatio(surface, fill)) Color.White else surface

/**
 * Draws the Luminous Design Language perimeter energy (feathered volumetric outer bloom + crisp
 * 1.5 dp spectral rim) around the near-void high-contrast draft well.
 *
 * Infinite animations are only created when motion is live and are read strictly inside the draw
 * phase so layout bounds never shift and `uiautomator dump` stays idle.
 */
@Composable
internal fun Modifier.luminousComposerShell(
    palette: LuminousComposerPalette,
    cadence: LuminousCadence,
    cornerRadius: Dp,
    onArtwork: Boolean,
): Modifier {
    val moving = isArtworkMotionLive() && cadence != LuminousCadence.Ready
    val transitionDuration = if (cadence == LuminousCadence.Ready) 240 else 300
    val targetRimAlpha = when (cadence) {
        LuminousCadence.Idle -> 0.42f
        LuminousCadence.Focused -> 0.94f
        LuminousCadence.Thinking -> 1.0f
        LuminousCadence.Ready -> 0.28f
    }
    val targetBloomMin = when (cadence) {
        LuminousCadence.Idle -> 0.13f
        LuminousCadence.Focused -> 0.44f
        LuminousCadence.Thinking -> 0.58f
        LuminousCadence.Ready -> 0.10f
    }
    val targetBloomMax = when (cadence) {
        LuminousCadence.Idle -> 0.25f
        LuminousCadence.Focused -> 0.58f
        LuminousCadence.Thinking -> 0.72f
        LuminousCadence.Ready -> 0.10f
    }

    val rimAlpha: State<Float> = animateFloatAsState(
        targetValue = targetRimAlpha,
        animationSpec = tween(transitionDuration, easing = ThreadMotion.Ease),
        label = "lumenRimAlpha",
    )
    val bloomMin: State<Float> = animateFloatAsState(
        targetValue = targetBloomMin,
        animationSpec = tween(transitionDuration, easing = ThreadMotion.Ease),
        label = "lumenBloomMin",
    )
    val bloomMax: State<Float> = animateFloatAsState(
        targetValue = targetBloomMax,
        animationSpec = tween(transitionDuration, easing = ThreadMotion.Ease),
        label = "lumenBloomMax",
    )

    val driftMs = when (cadence) {
        LuminousCadence.Thinking -> 4_800
        LuminousCadence.Focused -> 9_000
        LuminousCadence.Idle -> 14_000
        LuminousCadence.Ready -> 14_000
    }
    val breathMs = when (cadence) {
        LuminousCadence.Thinking -> 3_200
        LuminousCadence.Focused -> 4_000
        LuminousCadence.Idle -> 4_800
        LuminousCadence.Ready -> 4_800
    }

    val staticZero = remember { mutableFloatStateOf(0f) }
    val staticMid = remember { mutableFloatStateOf(0.5f) }
    val drift: State<Float>
    val breath: State<Float>
    if (moving) {
        val infinite = rememberInfiniteTransition(label = "luminousComposer")
        drift = infinite.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(driftMs, easing = if (cadence == LuminousCadence.Thinking) LinearEasing else ThreadMotion.Ease),
                repeatMode = RepeatMode.Reverse,
            ),
            label = "lumenDrift",
        )
        breath = infinite.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(breathMs, easing = ThreadMotion.Ease),
                repeatMode = RepeatMode.Reverse,
            ),
            label = "lumenBreath",
        )
    } else {
        drift = staticZero
        breath = staticMid
    }

    val surfaceAlpha = if (onArtwork) 0.90f else 0.94f

    return this
        .drawBehind {
            val w = size.width
            val h = size.height
            if (w <= 0f || h <= 0f) return@drawBehind
            val radiusPx = cornerRadius.toPx()
            val cr = CornerRadius(radiusPx, radiusPx)

            // Smooth horizontal sweep along a 2.2x gradient span (matches CSS background-size: 220%)
            val span = w * 2.2f
            val shift = -drift.value * (span - w)
            val bloomBrush = Brush.linearGradient(
                colors = palette.bloomStops,
                start = Offset(shift, 0f),
                end = Offset(shift + span, h * 0.35f),
            )

            // Feathered multi-ring volumetric outer bloom (pure Compose, works identically on Android + iOS)
            val bloomStrength = bloomMin.value + (bloomMax.value - bloomMin.value) * breath.value
            val ringDp = floatArrayOf(4f, 9f, 15f, 22f)
            val ringWeight = floatArrayOf(0.30f, 0.18f, 0.10f, 0.045f)
            for (i in ringDp.indices) {
                val strokePx = ringDp[i].dp.toPx()
                val pad = strokePx * 0.35f
                drawRoundRect(
                    brush = bloomBrush,
                    topLeft = Offset(-pad, -pad),
                    size = Size(w + pad * 2f, h + pad * 2f),
                    cornerRadius = CornerRadius(radiusPx + pad, radiusPx + pad),
                    style = Stroke(width = strokePx),
                    alpha = (bloomStrength * ringWeight[i]).coerceIn(0f, 1f),
                )
            }

            // Near-void high-contrast inner draft well
            drawRoundRect(
                color = palette.surface.copy(alpha = surfaceAlpha),
                cornerRadius = cr,
            )

            // Subtle theme-tinted dual radial inner corner washes (core top-start, accent2 bottom-end)
            val coreWashRadius = maxOf(w * 0.62f, h * 1.15f)
            drawRoundRect(
                brush = Brush.radialGradient(
                    colors = listOf(palette.core.copy(alpha = 0.068f), Color.Transparent),
                    center = Offset(w * 0.12f, 0f),
                    radius = coreWashRadius,
                ),
                cornerRadius = cr,
            )
            val accent2WashRadius = maxOf(w * 0.56f, h * 1.05f)
            drawRoundRect(
                brush = Brush.radialGradient(
                    colors = listOf(palette.accent2.copy(alpha = 0.068f), Color.Transparent),
                    center = Offset(w * 0.88f, h),
                    radius = accent2WashRadius,
                ),
                cornerRadius = cr,
            )
        }
        .drawWithContent {
            drawContent()
            val w = size.width
            val h = size.height
            if (w <= 0f || h <= 0f) return@drawWithContent
            val radiusPx = cornerRadius.toPx()
            val cr = CornerRadius(radiusPx, radiusPx)
            val span = w * 2.2f
            val shift = -drift.value * (span - w)
            val rimBrush = Brush.linearGradient(
                colors = palette.rimStops,
                start = Offset(shift, 0f),
                end = Offset(shift + span, h * 0.35f),
            )

            // Faint top specular inset hairline
            val inset = 1.dp.toPx()
            drawRoundRect(
                brush = Brush.verticalGradient(
                    0f to palette.incandescent.copy(alpha = 0.11f),
                    0.35f to Color.Transparent,
                    startY = 0f,
                    endY = h,
                ),
                topLeft = Offset(inset, inset),
                size = Size((w - inset * 2f).coerceAtLeast(0f), (h - inset * 2f).coerceAtLeast(0f)),
                cornerRadius = CornerRadius((radiusPx - inset).coerceAtLeast(0f), (radiusPx - inset).coerceAtLeast(0f)),
                style = Stroke(width = 1.dp.toPx()),
            )

            // Crisp thin spectral perimeter rim
            val strokePx = 1.5.dp.toPx()
            val half = strokePx * 0.5f
            drawRoundRect(
                brush = rimBrush,
                topLeft = Offset(half, half),
                size = Size((w - strokePx).coerceAtLeast(0f), (h - strokePx).coerceAtLeast(0f)),
                cornerRadius = CornerRadius((radiusPx - half).coerceAtLeast(0f), (radiusPx - half).coerceAtLeast(0f)),
                style = Stroke(width = strokePx),
                alpha = rimAlpha.value.coerceIn(0f, 1f),
            )
        }
}

/**
 * Shared Luminous Design Language surface styling for Native Thread View cards, dialogs, pills,
 * and sheets across all 8 artwork themes. When Original/OG (`Palette.artwork == null`) is active,
 * falls back cleanly to standard [ThreadPalette] / [Palette] hairline surfaces with zero glow.
 */
internal fun Modifier.luminousSurfaceCard(
    palette: LuminousComposerPalette?,
    cornerRadius: Dp = 14.dp,
    emphasized: Boolean = false,
    accentOverride: Color? = null,
    ogFill: Color = ai.factory.droidoffice.ui.theme.ThreadPalette.Surface,
    ogBorder: Color = ai.factory.droidoffice.ui.theme.ThreadPalette.BorderStrong,
): Modifier {
    if (palette == null) {
        return this.drawBehind {
            val r = CornerRadius(cornerRadius.toPx(), cornerRadius.toPx())
            drawRoundRect(color = ogFill, cornerRadius = r)
            val stroke = 1.dp.toPx()
            val half = stroke * 0.5f
            drawRoundRect(
                color = accentOverride?.copy(alpha = 0.45f) ?: ogBorder,
                topLeft = Offset(half, half),
                size = Size((size.width - stroke).coerceAtLeast(0f), (size.height - stroke).coerceAtLeast(0f)),
                cornerRadius = CornerRadius((cornerRadius.toPx() - half).coerceAtLeast(0f)),
                style = Stroke(width = stroke),
            )
        }
    }
    return this.drawBehind {
        val w = size.width
        val h = size.height
        if (w <= 0f || h <= 0f) return@drawBehind
        val radiusPx = cornerRadius.toPx()
        val cr = CornerRadius(radiusPx, radiusPx)
        val primary = accentOverride ?: palette.core
        val secondary = accentOverride ?: palette.accent2

        // Soft feathered volumetric outer glow (kept tight so cards sit cleanly in lists & sheets)
        val bloomBrush = Brush.linearGradient(
            colors = if (accentOverride != null) {
                listOf(accentOverride.copy(alpha = 0.45f), palette.hi.copy(alpha = 0.35f), accentOverride.copy(alpha = 0.3f))
            } else {
                palette.bloomStops
            },
            start = Offset.Zero,
            end = Offset(w, h * 0.6f),
        )
        val glowStrength = if (emphasized) 0.48f else 0.24f
        val rings = floatArrayOf(3f, 7f)
        val weights = floatArrayOf(0.28f, 0.12f)
        for (i in rings.indices) {
            val strokePx = rings[i].dp.toPx()
            val pad = strokePx * 0.3f
            drawRoundRect(
                brush = bloomBrush,
                topLeft = Offset(-pad, -pad),
                size = Size(w + pad * 2f, h + pad * 2f),
                cornerRadius = CornerRadius(radiusPx + pad, radiusPx + pad),
                style = Stroke(width = strokePx),
                alpha = (glowStrength * weights[i]).coerceIn(0f, 1f),
            )
        }

        // Layered translucent deep surface
        drawRoundRect(
            color = palette.surface.copy(alpha = if (emphasized) 0.94f else 0.88f),
            cornerRadius = cr,
        )

        // Hue-shifted dual radial inner washes (light-driven depth)
        drawRoundRect(
            brush = Brush.radialGradient(
                colors = listOf(primary.copy(alpha = if (emphasized) 0.12f else 0.075f), Color.Transparent),
                center = Offset(w * 0.14f, 0f),
                radius = maxOf(w * 0.65f, h * 1.1f),
            ),
            cornerRadius = cr,
        )
        drawRoundRect(
            brush = Brush.radialGradient(
                colors = listOf(secondary.copy(alpha = if (emphasized) 0.10f else 0.06f), Color.Transparent),
                center = Offset(w * 0.86f, h),
                radius = maxOf(w * 0.55f, h * 1.0f),
            ),
            cornerRadius = cr,
        )

        // Subtle top specular inset highlight
        val inset = 1.dp.toPx()
        drawRoundRect(
            brush = Brush.verticalGradient(
                0f to palette.incandescent.copy(alpha = if (emphasized) 0.16f else 0.10f),
                0.35f to Color.Transparent,
                startY = 0f,
                endY = h,
            ),
            topLeft = Offset(inset, inset),
            size = Size((w - inset * 2f).coerceAtLeast(0f), (h - inset * 2f).coerceAtLeast(0f)),
            cornerRadius = CornerRadius((radiusPx - inset).coerceAtLeast(0f)),
            style = Stroke(width = 1.dp.toPx()),
        )

        // Crisp spectral perimeter rim
        val rimBrush = Brush.linearGradient(
            colors = if (accentOverride != null) {
                listOf(accentOverride.copy(alpha = 0.72f), palette.hi.copy(alpha = 0.72f), accentOverride.copy(alpha = 0.5f))
            } else {
                palette.rimStops
            },
            start = Offset.Zero,
            end = Offset(w, h * 0.45f),
        )
        val strokePx = if (emphasized) 1.35.dp.toPx() else 1.dp.toPx()
        val half = strokePx * 0.5f
        drawRoundRect(
            brush = rimBrush,
            topLeft = Offset(half, half),
            size = Size((w - strokePx).coerceAtLeast(0f), (h - strokePx).coerceAtLeast(0f)),
            cornerRadius = CornerRadius((radiusPx - half).coerceAtLeast(0f)),
            style = Stroke(width = strokePx),
            alpha = if (emphasized) 0.86f else 0.46f,
        )
    }
}

/** ModalBottomSheet / AlertDialog container color honoring each theme's luminous surface, or clean OG surface. */
internal fun luminousSheetContainer(palette: LuminousComposerPalette?): Color =
    palette?.surface?.copy(alpha = 0.97f) ?: ai.factory.droidoffice.ui.theme.Palette.Surface

/** Luminous primary action fill brush across all 8 themes; solid Accent on Original/OG. */
internal fun luminousPrimaryBrush(palette: LuminousComposerPalette?): Brush =
    if (palette != null) {
        Brush.linearGradient(listOf(palette.core, palette.mid, palette.hi))
    } else {
        Brush.linearGradient(listOf(ai.factory.droidoffice.ui.theme.Palette.Accent, ai.factory.droidoffice.ui.theme.Palette.Accent))
    }

/** Readable ink over [luminousPrimaryBrush]. */
internal fun luminousPrimaryInk(palette: LuminousComposerPalette?): Color =
    if (palette != null) luminousContrastInk(palette.surface, palette.core)
    else luminousContrastInk(ai.factory.droidoffice.ui.theme.Palette.Bg, ai.factory.droidoffice.ui.theme.Palette.Accent)
