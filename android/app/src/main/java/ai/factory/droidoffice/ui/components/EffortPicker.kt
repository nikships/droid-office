package ai.factory.droidoffice.ui.components

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.factory.droidoffice.ui.theme.LocalOfficeType
import ai.factory.droidoffice.ui.theme.Palette
import ai.factory.droidoffice.ui.theme.artwork.Artwork
import kotlin.math.roundToInt

@Immutable
data class EffortSliderOption(
    val wire: String?,
    val label: String,
    val tagKey: String = wire ?: "default",
)

@Immutable
private data class SliderColors(
    val cardBrush: Brush,
    val cardBorder: Color,
    val trackBg: Color,
    val trackBorder: Color,
    val fillColors: List<Color>,
    val glow: Color,
    val dotInactive: Color,
    val dotActive: Color,
    val monoReadout: Boolean = false,
)

private fun sliderColors(artwork: Artwork?): SliderColors = when (artwork?.id) {
    "carbons-copy" -> SliderColors(
        cardBrush = Brush.linearGradient(listOf(Color(0xE618181E), Color(0xF00A0A0E))),
        cardBorder = Color(0x21FFFFFF),
        trackBg = Color(0xC7050508),
        trackBorder = Color(0x1AFFFFFF),
        fillColors = listOf(Color(0xFF4B57C4), Color(0xFFC65018), Color(0xFFFF6A1F)),
        glow = Color(0x9EFA6A1F),
        dotInactive = Color(0x4DFFFFFF),
        dotActive = Color(0xA8FFF6EE),
        monoReadout = true,
    )
    "nightly-orbit" -> SliderColors(
        cardBrush = Brush.linearGradient(listOf(Color(0xE0100D2C), Color(0xEB0A081C))),
        cardBorder = Color(0x2ED9CCFF),
        trackBg = Color(0xB8070516),
        trackBorder = Color(0x24D9CCFF),
        fillColors = listOf(Color(0xFF5D47BF), Color(0xFFA97BFF), Color(0xFFFF824D)),
        glow = Color(0xA3A97BFF),
        dotInactive = Color(0x57D9CCFF),
        dotActive = Color(0xA8FFF6FF),
    )
    "neo-tokyo" -> SliderColors(
        cardBrush = Brush.linearGradient(listOf(Color(0xD624102A), Color(0xE60C101F), Color(0xD60C2432))),
        cardBorder = Color(0x2EE2DCFF),
        trackBg = Color(0xC706070F),
        trackBorder = Color(0x24E2DCFF),
        fillColors = listOf(Color(0xFFFF3F8E), Color(0xFFCF4FC8), Color(0xFF2FE0FF)),
        glow = Color(0xA62FE0FF),
        dotInactive = Color(0x4DE2DCFF),
        dotActive = Color(0x9906060D),
    )
    "kyoto-firefly" -> SliderColors(
        cardBrush = Brush.linearGradient(listOf(Color(0xEB05140F), Color(0xDB0D2119), Color(0xD1222C1C))),
        cardBorder = Color(0x38F3C45A),
        trackBg = Color(0xCC030C09),
        trackBorder = Color(0x24D7F0E0),
        fillColors = listOf(Color(0xFF278A67), Color(0xFF63BD7B), Color(0xFFF3C45A)),
        glow = Color(0x9EF3C45A),
        dotInactive = Color(0x4DD7F0E0),
        dotActive = Color(0x9E04100C),
    )
    "orbital-foundry" -> SliderColors(
        cardBrush = Brush.linearGradient(listOf(Color(0xD6242C38), Color(0xE611151D), Color(0xDB2C1814))),
        cardBorder = Color(0x29FFD9CC),
        trackBg = Color(0xC7090A0E),
        trackBorder = Color(0x1FFFD9CC),
        fillColors = listOf(Color(0xFF4370A6), Color(0xFFA5523B), Color(0xFFFF803B), Color(0xFFFFB347)),
        glow = Color(0x9EFFB347),
        dotInactive = Color(0x4DFFD9CC),
        dotActive = Color(0x94100805),
    )
    "abyssal-biolume" -> SliderColors(
        cardBrush = Brush.linearGradient(listOf(Color(0xD6082A36), Color(0xEB030F1A))),
        cardBorder = Color(0x382EE6D6),
        trackBg = Color(0xCC020B14),
        trackBorder = Color(0x24C9F4FF),
        fillColors = listOf(Color(0xFF6254DC), Color(0xFF229FC4), Color(0xFF2EE6D6)),
        glow = Color(0xA62EE6D6),
        dotInactive = Color(0x52C9F4FF),
        dotActive = Color(0x9E020B14),
    )
    "astral-cathedral" -> SliderColors(
        cardBrush = Brush.linearGradient(listOf(Color(0xD6301D42), Color(0xEB150D21))),
        cardBorder = Color(0x3DF0CB91),
        trackBg = Color(0xCC0B0814),
        trackBorder = Color(0x26E6DBFF),
        fillColors = listOf(Color(0xFF7E59B2), Color(0xFFBF83AA), Color(0xFFF0CB91)),
        glow = Color(0x9EF0CB91),
        dotInactive = Color(0x52E6DBFF),
        dotActive = Color(0x9E0D0A16),
    )
    "sakura-mist" -> SliderColors(
        cardBrush = Brush.linearGradient(listOf(Color(0xD6402234), Color(0xEB231420))),
        cardBorder = Color(0x42EFACC0),
        trackBg = Color(0xC7160D13),
        trackBorder = Color(0x29FFE0EC),
        fillColors = listOf(Color(0xFF8B4366), Color(0xFFC86B8E), Color(0xFFEFACC0)),
        glow = Color(0x9EEFACC0),
        dotInactive = Color(0x57FFE0EC),
        dotActive = Color(0x991A1117),
    )
    else -> SliderColors(
        cardBrush = Brush.verticalGradient(listOf(Color(0x0DFFFFFF), Color(0x07FFFFFF))),
        cardBorder = Color(0x1CFFFFFF),
        trackBg = Color(0x14FFFFFF),
        trackBorder = Color(0x14FFFFFF),
        fillColors = listOf(Color(0xFFCF4E0E), Color(0xFFEE6018), Color(0xFFFF7C3A)),
        glow = Color(0x85EE6018),
        dotInactive = Color(0x47FFFFFF),
        dotActive = Color(0x9EFFFFFF),
    )
}

/**
 * Stepped capsule-track effort slider matching the web/Mac companion picker: tapping any stop or
 * dragging along the pill smoothly animates the active gradient capsule, white thumb, and directional
 * level readout across every companion theme.
 */
@Composable
fun EffortSlider(
    label: String,
    options: List<EffortSliderOption>,
    selectedWire: String?,
    onSelect: (String?) -> Unit,
    tagFor: (String) -> String,
    modifier: Modifier = Modifier,
    meta: String? = null,
    pinSelected: Boolean = false,
) {
    if (options.isEmpty()) return
    val haptics = LocalHapticFeedback.current
    val artwork = Palette.artwork
    val colors = remember(artwork?.id) { sliderColors(artwork) }

    val selectedIndex = remember(options, selectedWire) {
        options.indexOfFirst { it.wire == selectedWire }.let { if (it >= 0) it else 0 }
    }
    val targetFraction = if (options.size > 1) selectedIndex.toFloat() / (options.size - 1) else 0f

    var dragging by remember { mutableStateOf(false) }
    var dragFraction by remember { mutableFloatStateOf(targetFraction) }
    var lastIndex by remember { mutableIntStateOf(selectedIndex) }
    var direction by remember { mutableIntStateOf(0) }
    val thumbStretch = remember { Animatable(1f) }

    LaunchedEffect(selectedIndex) {
        val diff = selectedIndex - lastIndex
        if (diff != 0) {
            direction = diff
            lastIndex = selectedIndex
            thumbStretch.snapTo(1f)
            thumbStretch.animateTo(1.2f, tween(120, easing = FastOutSlowInEasing))
            thumbStretch.animateTo(1f, spring(dampingRatio = 0.72f, stiffness = Spring.StiffnessMediumLow))
        }
    }

    val animatedFraction by animateFloatAsState(
        targetValue = if (dragging) dragFraction else targetFraction,
        animationSpec = if (dragging) spring(stiffness = Spring.StiffnessHigh) else spring(dampingRatio = 0.86f, stiffness = Spring.StiffnessMediumLow),
        label = "effort_fraction",
    )

    fun selectStop(index: Int, tapped: Boolean = false) {
        val clamped = index.coerceIn(0, options.lastIndex)
        val picked = options[clamped]
        if (clamped != selectedIndex || picked.wire != selectedWire || (tapped && pinSelected)) {
            haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
            onSelect(picked.wire)
        }
    }

    val shape = RoundedCornerShape(12.dp)
    val selectedOption = options[selectedIndex]
    val readoutStyle = if (colors.monoReadout) {
        LocalOfficeType.current.monoBody.copy(fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = Palette.Text)
    } else {
        MaterialTheme.typography.titleSmall.copy(fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = Palette.Text)
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.cardBrush)
            .border(1.dp, colors.cardBorder, shape)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, fontWeight = FontWeight.Medium, color = Palette.TextSecondary),
            )
            if (!meta.isNullOrEmpty()) {
                Text(
                    text = meta,
                    style = LocalOfficeType.current.eyebrow.copy(fontSize = 10.sp, color = Palette.TextTertiary),
                )
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            BoxWithConstraints(
                modifier = Modifier
                    .weight(1f)
                    .height(28.dp)
                    .pointerInput(options) {
                        val radius = size.height / 2f
                        val usable = (size.width - radius * 2f).coerceAtLeast(1f)
                        fun fractionAt(x: Float) = ((x - radius) / usable).coerceIn(0f, 1f)
                        fun indexAt(f: Float) = if (options.size > 1) (f * (options.size - 1)).roundToInt() else 0

                        detectTapGestures { offset ->
                            if (options.size > 1) selectStop(indexAt(fractionAt(offset.x)), tapped = true)
                        }
                    }
                    .pointerInput(options) {
                        if (options.size <= 1) return@pointerInput
                        val radius = size.height / 2f
                        val usable = (size.width - radius * 2f).coerceAtLeast(1f)
                        fun fractionAt(x: Float) = ((x - radius) / usable).coerceIn(0f, 1f)
                        fun indexAt(f: Float) = (f * (options.size - 1)).roundToInt()

                        detectHorizontalDragGestures(
                            onDragStart = { start ->
                                dragging = true
                                val f = fractionAt(start.x)
                                dragFraction = f
                                selectStop(indexAt(f))
                            },
                            onHorizontalDrag = { change, _ ->
                                change.consume()
                                val f = fractionAt(change.position.x)
                                dragFraction = f
                                selectStop(indexAt(f))
                            },
                            onDragEnd = { dragging = false },
                            onDragCancel = { dragging = false },
                        )
                    },
            ) {
                val density = LocalDensity.current
                val widthPx = with(density) { maxWidth.toPx() }
                val heightPx = with(density) { 28.dp.toPx() }
                val hitboxPx = with(density) { 26.dp.toPx() }
                val radiusPx = heightPx / 2f
                val usablePx = (widthPx - heightPx).coerceAtLeast(0f)
                val f = if (dragging) dragFraction else animatedFraction

                Canvas(Modifier.fillMaxSize()) {
                    val corner = CornerRadius(radiusPx, radiusPx)
                    drawRoundRect(color = colors.trackBg, cornerRadius = corner)
                    drawRoundRect(color = colors.trackBorder, cornerRadius = corner, style = Stroke(1.dp.toPx()))

                    val fillWidth = (heightPx + usablePx * f).coerceIn(heightPx, widthPx)
                    drawRoundRect(
                        brush = Brush.horizontalGradient(colors = colors.fillColors, startX = 0f, endX = fillWidth),
                        size = Size(fillWidth, size.height),
                        cornerRadius = corner,
                    )

                    val dotRadius = 2.dp.toPx()
                    val count = options.size
                    for (i in 0 until count) {
                        val stopP = if (count > 1) i.toFloat() / (count - 1) else 0f
                        val dotX = radiusPx + usablePx * stopP
                        val dotColor = if (i < selectedIndex) colors.dotActive else colors.dotInactive
                        drawCircle(color = dotColor, radius = dotRadius, center = Offset(dotX, size.height / 2f))
                    }

                    val thumbCenter = Offset(radiusPx + usablePx * f, size.height / 2f)
                    val thumbRadius = 9.5.dp.toPx()
                    drawCircle(
                        brush = Brush.radialGradient(listOf(colors.glow, Color.Transparent), center = thumbCenter, radius = thumbRadius * 1.8f),
                        radius = thumbRadius * 1.8f,
                        center = thumbCenter,
                    )
                    val stretch = thumbStretch.value
                    scale(scaleX = stretch, scaleY = 2f - stretch, pivot = thumbCenter) {
                        drawCircle(color = Color(0x45000000), radius = thumbRadius + 1.dp.toPx(), center = thumbCenter.copy(y = thumbCenter.y + 1.dp.toPx()))
                        drawCircle(color = Color.White, radius = thumbRadius, center = thumbCenter)
                    }
                }

                options.forEachIndexed { idx, opt ->
                    val stopP = if (options.size > 1) idx.toFloat() / (options.size - 1) else 0f
                    val centerPx = radiusPx + usablePx * stopP
                    val isSelected = idx == selectedIndex
                    Box(
                        modifier = Modifier
                            .offset { IntOffset((centerPx - hitboxPx / 2f).roundToInt(), 0) }
                            .width(26.dp)
                            .fillMaxHeight()
                            .semantics { contentDescription = opt.label }
                            .selectable(selected = isSelected, role = Role.RadioButton) { selectStop(idx, tapped = true) }
                            .tagged(tagFor(opt.tagKey)),
                    )
                }
            }

            Box(
                modifier = Modifier.widthIn(min = 64.dp),
                contentAlignment = Alignment.CenterEnd,
            ) {
                AnimatedContent(
                    targetState = selectedOption.label,
                    transitionSpec = {
                        val offsetSign = if (direction >= 0) 1 else -1
                        (slideInVertically(tween(200, easing = FastOutSlowInEasing)) { offsetSign * (it / 2) } + fadeIn(tween(180))) togetherWith
                            (slideOutVertically(tween(160, easing = FastOutSlowInEasing)) { -offsetSign * (it / 2) } + fadeOut(tween(140)))
                    },
                    label = "effort_readout",
                ) { text ->
                    Text(
                        text = text,
                        style = readoutStyle,
                        textAlign = TextAlign.End,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}
