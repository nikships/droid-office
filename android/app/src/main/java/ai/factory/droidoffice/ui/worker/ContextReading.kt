package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import ai.factory.droidoffice.ui.components.*
import ai.factory.droidoffice.ui.theme.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.*
/** The worker header's context reading (`dashboard-pane/context-meter.ts` on the web): quiet text below the long-context zone, amber from it, red from 90%. Tapping it opens the card. */
@Composable internal fun ContextReadingChip(meter: ContextMeter, narrow: Boolean, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val color = toneColor(meter.tone)
    Box(
        modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClickLabel = "Show context details", onClick = onOpen)
            .semantics { contentDescription = meter.label }.tagged(Tags.Worker.CONTEXT).padding(horizontal = 2.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            if (narrow) meter.brief else meter.text,
            style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, lineHeight = 15.sp, color = color),
            maxLines = 1,
            modifier = Modifier.clip(CircleShape).background(if (meter.tone == ContextMeter.Tone.Full) Palette.Danger.copy(alpha = 0.12f) else Color.Transparent).padding(horizontal = 8.dp, vertical = 3.dp).clearAndSetSemantics { },
        )
    }
}
/** The 2dp line along the header's bottom edge: how much of the limit is used, with a notch at the long-context zone. Drawn only when there is a share. */
@Composable internal fun ContextLine(percent: Int, tone: ContextMeter.Tone, zone: Int, modifier: Modifier = Modifier) {
    val fill = if (tone == ContextMeter.Tone.Calm) Palette.TextTertiary.copy(alpha = 0.45f) else toneColor(tone)
    val notch = Palette.TextTertiary
    Canvas(modifier.fillMaxWidth().height(2.dp).tagged(Tags.Worker.CONTEXT_LINE)) { drawShare(percent, fill, 0f, size.height, null, zone, notch, 1.dp.toPx()) }
}
/** The reading's card: what is used, a bar with the zone's tick, the room left, the long-context note once past the zone, and a model window that differs from the limit. */
@Composable internal fun ContextCard(meter: ContextMeter, zone: Int, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.tagged(Tags.Worker.CONTEXT_CARD),
        containerColor = Palette.SurfaceRaised,
        shape = RoundedCornerShape(16.dp),
        title = { Text("Context") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(meter.detail, style = MaterialTheme.typography.bodyMedium, color = Palette.Text)
                meter.percent?.let { ContextBar(it, meter.tone, zone) }
                Text(meter.room, style = MaterialTheme.typography.bodyMedium, color = Palette.TextSecondary)
                if (meter.past) Text(ContextMeter.NOTE, style = MaterialTheme.typography.bodySmall, color = Palette.TextTertiary)
                meter.window?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Palette.TextTertiary) }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss, modifier = Modifier.tagged(Tags.Worker.CONTEXT_DONE)) { Text("Done", color = Palette.TextSecondary) } },
    )
}
@Composable private fun ContextBar(percent: Int, tone: ContextMeter.Tone, zone: Int) {
    val track = Palette.Border
    val fill = if (tone == ContextMeter.Tone.Calm) Palette.TextSecondary else toneColor(tone)
    val tick = Palette.Text
    Canvas(Modifier.fillMaxWidth().padding(vertical = 4.dp).height(10.dp)) {
        val h = 4.dp.toPx()
        val top = (size.height - h) / 2
        drawRoundRect(track, Offset(0f, top), Size(size.width, h), CornerRadius(h / 2))
        drawShare(percent, fill, top, h, CornerRadius(h / 2), zone, tick, 1.5.dp.toPx())
    }
}
/** The used share as a fill from the left, `height` tall at `top` (rounded when `round` is given), and a full-height tick `tickWidth` wide at the zone. */
private fun DrawScope.drawShare(percent: Int, fill: Color, top: Float, height: Float, round: CornerRadius?, zone: Int, tick: Color, tickWidth: Float) {
    val filled = Size(size.width * percent / 100f, height)
    if (round != null) drawRoundRect(fill, Offset(0f, top), filled, round) else drawRect(fill, Offset(0f, top), filled)
    if (zone > 0) drawRect(tick, Offset(size.width * zone / 100f - tickWidth / 2, 0f), Size(tickWidth, size.height))
}
private fun toneColor(tone: ContextMeter.Tone): Color = when (tone) {
    ContextMeter.Tone.Calm -> Palette.TextTertiary
    ContextMeter.Tone.Zone -> Palette.Warning
    ContextMeter.Tone.Full -> Palette.Danger
}
