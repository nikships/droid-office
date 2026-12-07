package ai.factory.droidoffice.ui.worker

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.factory.droidoffice.core.AskUserPromptQuestion
import ai.factory.droidoffice.core.DaemonPromptAnswer
import ai.factory.droidoffice.core.DaemonPromptReplyPayload
import ai.factory.droidoffice.core.Tags
import ai.factory.droidoffice.core.ThreadInteractivePrompt
import ai.factory.droidoffice.ui.components.Spinner
import ai.factory.droidoffice.ui.components.tagged
import ai.factory.droidoffice.ui.theme.LocalOfficeType
import ai.factory.droidoffice.ui.theme.OfficeIcons
import ai.factory.droidoffice.ui.theme.Palette
import ai.factory.droidoffice.ui.theme.ThreadPalette
import ai.factory.droidoffice.ui.theme.artwork.LuminousComposerPalette

/**
 * Native inline interactive prompt card anchored above the composer for daemon-hosted workers
 * (`AskUser`, `ExitSpecMode`, `PickOptions`, `ToolPermission`). Styled with each theme's
 * [LuminousComposerPalette] when an artwork theme is active, and crisp industrial framing on OG.
 */
@Composable
internal fun ThreadPromptCard(
    prompt: ThreadInteractivePrompt,
    connected: Boolean,
    submitting: Boolean,
    onReply: (promptRequestId: String, kind: String, payload: DaemonPromptReplyPayload) -> Unit,
    modifier: Modifier = Modifier,
) {
    val luminous = Palette.artwork?.luminous
    val cardRadius = if (luminous != null) 18.dp else 8.dp
    Box(
        modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier
                .widthIn(max = READING_WIDTH + 24.dp)
                .fillMaxWidth()
                .luminousSurfaceCard(luminous, cornerRadius = cardRadius, emphasized = true)
                .clip(RoundedCornerShape(cardRadius))
                .tagged(Tags.Worker.PROMPT_CARD)
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            when (prompt) {
                is ThreadInteractivePrompt.AskUser -> AskUserPromptBody(prompt, luminous, connected && !submitting, submitting, onReply)
                is ThreadInteractivePrompt.ExitSpecMode -> ExitSpecPromptBody(prompt, luminous, connected && !submitting, submitting, onReply)
                is ThreadInteractivePrompt.PickOptions -> PickOptionsPromptBody(prompt, luminous, connected && !submitting, submitting, onReply)
                is ThreadInteractivePrompt.ToolPermission -> ToolPermissionPromptBody(prompt, luminous, connected && !submitting, submitting, onReply)
            }
        }
    }
}

@Composable
private fun PromptHeaderChip(label: String, luminous: LuminousComposerPalette?, accent: Color = luminous?.hi ?: Palette.Accent) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            Modifier
                .clip(RoundedCornerShape(999.dp))
                .background(accent.copy(alpha = 0.16f))
                .border(1.dp, accent.copy(alpha = 0.36f), RoundedCornerShape(999.dp))
                .padding(horizontal = 8.dp, vertical = 2.dp),
        ) {
            Text(
                label.uppercase(),
                style = LocalOfficeType.current.eyebrow.copy(fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = accent),
            )
        }
    }
}

@Composable
private fun PromptPrimaryButton(
    label: String,
    luminous: LuminousComposerPalette?,
    enabled: Boolean,
    loading: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(if (luminous != null) 999.dp else 6.dp)
    val ink = luminousPrimaryInk(luminous)
    Row(
        Modifier
            .clip(shape)
            .then(
                if (enabled) Modifier.background(luminousPrimaryBrush(luminous))
                else Modifier.background(ThreadPalette.SurfaceHigh),
            )
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .tagged(tag)
            .heightIn(min = 38.dp)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (loading) Spinner(Modifier.size(14.dp), ink)
        Text(
            label,
            style = MaterialTheme.typography.labelLarge.copy(
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (enabled) ink else ThreadPalette.TextTertiary,
            ),
        )
    }
}

@Composable
private fun PromptSecondaryButton(
    label: String,
    luminous: LuminousComposerPalette?,
    enabled: Boolean,
    tag: String,
    color: Color = ThreadPalette.TextSecondary,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(if (luminous != null) 999.dp else 6.dp)
    val border = luminous?.hi?.copy(alpha = 0.24f) ?: ThreadPalette.BorderStrong
    val fill = if (luminous != null) luminous.surface.copy(alpha = 0.65f) else ThreadPalette.SurfaceHover
    Box(
        Modifier
            .clip(shape)
            .background(fill)
            .border(1.dp, border, shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .tagged(tag)
            .heightIn(min = 38.dp)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelLarge.copy(
                fontSize = 14.sp,
                color = if (enabled) color else ThreadPalette.TextTertiary,
            ),
        )
    }
}

@Composable
private fun promptFieldColors(luminous: LuminousComposerPalette?) = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = luminous?.hi ?: Palette.Accent,
    unfocusedBorderColor = luminous?.hi?.copy(alpha = 0.22f) ?: ThreadPalette.BorderStrong,
    focusedTextColor = ThreadPalette.Text,
    unfocusedTextColor = ThreadPalette.Text,
    cursorColor = luminous?.hi ?: Palette.Accent,
    focusedContainerColor = if (luminous != null) luminous.surface.copy(alpha = 0.6f) else ThreadPalette.Bg,
    unfocusedContainerColor = if (luminous != null) luminous.surface.copy(alpha = 0.45f) else ThreadPalette.Bg,
)

@Composable
private fun AskUserPromptBody(
    prompt: ThreadInteractivePrompt.AskUser,
    luminous: LuminousComposerPalette?,
    enabled: Boolean,
    submitting: Boolean,
    onReply: (String, String, DaemonPromptReplyPayload) -> Unit,
) {
    val questions = prompt.questions
    val total = questions.size
    var activeStep by remember(prompt.requestId) { mutableIntStateOf(0) }
    val safeStep = activeStep.coerceIn(0, (total - 1).coerceAtLeast(0))
    val selectedByQ = remember(prompt.requestId) { mutableStateMapOf<Int, Set<String>>() }
    val customByQ = remember(prompt.requestId) { mutableStateMapOf<Int, String>() }
    val accent = luminous?.hi ?: Palette.Accent

    fun questionAnswered(q: AskUserPromptQuestion): Boolean {
        val sel = selectedByQ[q.index].orEmpty()
        val custom = customByQ[q.index].orEmpty().trim()
        return sel.isNotEmpty() || custom.isNotEmpty()
    }

    val answeredCount = questions.count(::questionAnswered)
    val canSubmit = enabled && total > 0 && answeredCount == total
    val activeQuestion = questions.getOrNull(safeStep)
    val firstUnansweredPos = if (total > 1) {
        (1..total).map { (safeStep + it) % total }.firstOrNull { !questionAnswered(questions[it]) }
    } else {
        null
    }

    Column(
        Modifier.fillMaxWidth().tagged(Tags.Worker.PROMPT_ASK_USER),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PromptHeaderChip(if (total <= 1) "Question" else "Question ${safeStep + 1} of $total", luminous)
            if (total > 1) {
                Text(
                    if (answeredCount == total) "Ready to submit" else "$answeredCount/$total answered",
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontSize = 12.sp,
                        color = if (answeredCount == total) accent else ThreadPalette.TextSecondary,
                    ),
                )
            }
        }

        prompt.context?.takeIf { it.isNotBlank() }?.let { ctx ->
            Text(ctx, style = MaterialTheme.typography.bodyMedium.copy(color = ThreadPalette.TextSecondary))
        }

        if (total > 1) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                questions.forEachIndexed { idx, q ->
                    val isCurrent = idx == safeStep
                    val isDone = questionAnswered(q)
                    val chipShape = RoundedCornerShape(999.dp)
                    val chipBg = when {
                        isCurrent && luminous != null -> Brush.horizontalGradient(
                            listOf(
                                luminous.core.copy(alpha = 0.22f),
                                luminous.accent2.copy(alpha = 0.18f),
                            ),
                        )
                        isCurrent -> Brush.horizontalGradient(listOf(Palette.AccentMuted, Palette.AccentMuted))
                        luminous != null -> Brush.horizontalGradient(
                            listOf(luminous.surface.copy(alpha = 0.65f), luminous.surface.copy(alpha = 0.65f)),
                        )
                        else -> Brush.horizontalGradient(listOf(ThreadPalette.SurfaceHover, ThreadPalette.SurfaceHover))
                    }
                    val chipBorder = when {
                        isCurrent -> accent.copy(alpha = 0.72f)
                        isDone -> (luminous?.core ?: Palette.Accent).copy(alpha = 0.44f)
                        luminous != null -> luminous.hi.copy(alpha = 0.18f)
                        else -> ThreadPalette.Border
                    }
                    Row(
                        Modifier
                            .clip(chipShape)
                            .background(chipBg)
                            .border(1.dp, chipBorder, chipShape)
                            .clickable(enabled = !submitting) { activeStep = idx }
                            .tagged(Tags.Worker.promptStep(idx))
                            .padding(start = 6.dp, end = 10.dp, top = 5.dp, bottom = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Box(
                            Modifier
                                .size(18.dp)
                                .clip(CircleShape)
                                .background(
                                    when {
                                        isDone -> accent
                                        isCurrent -> accent.copy(alpha = 0.20f)
                                        else -> ThreadPalette.SurfaceHigh
                                    },
                                ),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (isDone) {
                                Icon(
                                    OfficeIcons.Check,
                                    contentDescription = null,
                                    tint = luminousPrimaryInk(luminous),
                                    modifier = Modifier.size(11.dp),
                                )
                            } else {
                                Text(
                                    "${idx + 1}",
                                    style = MaterialTheme.typography.labelSmall.copy(
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = if (isCurrent) accent else ThreadPalette.TextSecondary,
                                    ),
                                )
                            }
                        }
                        Text(
                            q.topic?.takeIf { it.isNotBlank() } ?: "Q${idx + 1}",
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.labelMedium.copy(
                                fontSize = 13.sp,
                                fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Medium,
                                color = if (isCurrent || isDone) ThreadPalette.Text else ThreadPalette.TextSecondary,
                            ),
                        )
                    }
                }
            }

            Box(
                Modifier
                    .fillMaxWidth()
                    .height(2.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(ThreadPalette.Border),
            ) {
                val fraction = (answeredCount.toFloat() / total.toFloat()).coerceIn(0f, 1f)
                if (fraction > 0f) {
                    val fillBrush = if (luminous != null) {
                        Brush.horizontalGradient(listOf(luminous.core, luminous.hi, luminous.accent2))
                    } else {
                        Brush.horizontalGradient(listOf(Palette.Accent, Palette.Accent))
                    }
                    Box(
                        Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(fraction)
                            .clip(RoundedCornerShape(999.dp))
                            .background(fillBrush),
                    )
                }
            }
        }

        if (activeQuestion != null) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .heightIn(max = 310.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                AskQuestionBlock(
                    question = activeQuestion,
                    qPos = safeStep,
                    selected = selectedByQ[activeQuestion.index].orEmpty(),
                    customText = customByQ[activeQuestion.index].orEmpty(),
                    luminous = luminous,
                    accent = accent,
                    enabled = enabled,
                    onToggleOption = { option ->
                        val current = selectedByQ[activeQuestion.index].orEmpty()
                        if (activeQuestion.multiSelect) {
                            selectedByQ[activeQuestion.index] = if (option in current) current - option else current + option
                        } else {
                            selectedByQ[activeQuestion.index] = setOf(option)
                            customByQ[activeQuestion.index] = ""
                        }
                    },
                    onCustomChange = { value ->
                        customByQ[activeQuestion.index] = value
                        if (!activeQuestion.multiSelect && value.trim().isNotEmpty()) {
                            selectedByQ[activeQuestion.index] = emptySet()
                        }
                    },
                )
            }
        }
    }

    val submitAnswers = {
        val answers = questions.map { q ->
            val parts = buildList {
                addAll(selectedByQ[q.index].orEmpty())
                customByQ[q.index]?.trim()?.takeIf { it.isNotEmpty() }?.let(::add)
            }
            DaemonPromptAnswer(index = q.index, question = q.question, answer = parts.joinToString(", "))
        }
        onReply(prompt.requestId, "ask_user", DaemonPromptReplyPayload.AskUser(answers = answers))
    }

    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PromptSecondaryButton("Cancel", luminous, enabled, Tags.Worker.PROMPT_CANCEL) {
            onReply(prompt.requestId, "ask_user", DaemonPromptReplyPayload.AskUser(cancelled = true))
        }
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (total > 1) {
                PromptSecondaryButton("Back", luminous, enabled && safeStep > 0, Tags.Worker.PROMPT_STEP_PREV) {
                    activeStep = (safeStep - 1).coerceAtLeast(0)
                }
                val onLast = safeStep >= total - 1
                if (!onLast) {
                    val currentDone = activeQuestion?.let(::questionAnswered) == true
                    if (canSubmit) {
                        PromptSecondaryButton("Next", luminous, enabled, Tags.Worker.PROMPT_STEP_NEXT) {
                            activeStep = (safeStep + 1).coerceAtMost(total - 1)
                        }
                        PromptPrimaryButton(
                            label = "Submit answers",
                            luminous = luminous,
                            enabled = true,
                            loading = submitting,
                            tag = Tags.Worker.PROMPT_SUBMIT,
                            onClick = submitAnswers,
                        )
                    } else if (currentDone) {
                        PromptPrimaryButton(
                            label = "Next",
                            luminous = luminous,
                            enabled = enabled,
                            loading = false,
                            tag = Tags.Worker.PROMPT_STEP_NEXT,
                        ) {
                            activeStep = (safeStep + 1).coerceAtMost(total - 1)
                        }
                    } else {
                        PromptSecondaryButton("Skip", luminous, enabled, Tags.Worker.PROMPT_STEP_NEXT) {
                            activeStep = (safeStep + 1).coerceAtMost(total - 1)
                        }
                    }
                } else {
                    if (!canSubmit && firstUnansweredPos != null && firstUnansweredPos != safeStep) {
                        PromptSecondaryButton(
                            "Q${firstUnansweredPos + 1}",
                            luminous,
                            enabled,
                            Tags.Worker.PROMPT_STEP_NEXT,
                        ) {
                            activeStep = firstUnansweredPos
                        }
                    }
                    PromptPrimaryButton(
                        label = "Submit answers",
                        luminous = luminous,
                        enabled = canSubmit,
                        loading = submitting,
                        tag = Tags.Worker.PROMPT_SUBMIT,
                        onClick = submitAnswers,
                    )
                }
            } else {
                PromptPrimaryButton(
                    label = "Submit",
                    luminous = luminous,
                    enabled = canSubmit,
                    loading = submitting,
                    tag = Tags.Worker.PROMPT_SUBMIT,
                    onClick = submitAnswers,
                )
            }
        }
    }
}

@Composable
private fun AskQuestionBlock(
    question: AskUserPromptQuestion,
    qPos: Int,
    selected: Set<String>,
    customText: String,
    luminous: LuminousComposerPalette?,
    accent: Color,
    enabled: Boolean,
    onToggleOption: (String) -> Unit,
    onCustomChange: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        question.topic?.takeIf { it.isNotBlank() }?.let { topic ->
            Text(topic.uppercase(), style = LocalOfficeType.current.eyebrow.copy(fontSize = 11.sp, color = accent))
        }
        Text(
            question.question,
            style = MaterialTheme.typography.titleMedium.copy(fontSize = 16.sp, lineHeight = 22.sp, color = ThreadPalette.Text),
        )
        if (question.multiSelect) {
            Text(
                "Select all that apply",
                style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, color = ThreadPalette.TextTertiary),
            )
        }
        question.options.forEachIndexed { oIdx, option ->
            val isSelected = option in selected
            val desc = question.optionDescriptions.getOrNull(oIdx)?.takeIf { it.isNotBlank() }
            val shape = RoundedCornerShape(10.dp)
            val rowBg = when {
                isSelected && luminous != null -> accent.copy(alpha = 0.14f)
                isSelected -> Palette.AccentMuted
                luminous != null -> luminous.surface.copy(alpha = 0.52f)
                else -> ThreadPalette.SurfaceHover
            }
            val rowBorder = when {
                isSelected -> accent.copy(alpha = 0.65f)
                luminous != null -> luminous.hi.copy(alpha = 0.14f)
                else -> ThreadPalette.Border
            }
            val modifier = Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(rowBg)
                .border(1.dp, rowBorder, shape)
                .then(
                    if (question.multiSelect) {
                        Modifier.toggleable(isSelected, enabled = enabled, role = Role.Checkbox) { onToggleOption(option) }
                    } else {
                        Modifier.selectable(isSelected, enabled = enabled, role = Role.RadioButton) { onToggleOption(option) }
                    },
                )
                .tagged(Tags.Worker.promptOption(qPos, oIdx))
                .padding(horizontal = 10.dp, vertical = 8.dp)
            Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (question.multiSelect) {
                    Checkbox(
                        checked = isSelected,
                        onCheckedChange = null,
                        enabled = enabled,
                        colors = CheckboxDefaults.colors(checkedColor = accent, uncheckedColor = ThreadPalette.TextTertiary),
                    )
                } else {
                    RadioButton(
                        selected = isSelected,
                        onClick = null,
                        enabled = enabled,
                        colors = RadioButtonDefaults.colors(selectedColor = accent, unselectedColor = ThreadPalette.TextTertiary),
                    )
                }
                Column(Modifier.weight(1f)) {
                    Text(option, style = MaterialTheme.typography.bodyLarge.copy(fontSize = 15.sp, lineHeight = 21.sp, color = ThreadPalette.Text, fontWeight = if (isSelected) FontWeight.Medium else FontWeight.Normal))
                    if (desc != null) {
                        Text(desc, style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.5.sp, lineHeight = 19.sp, color = ThreadPalette.TextSecondary))
                    }
                }
            }
        }
        OutlinedTextField(
            value = customText,
            onValueChange = onCustomChange,
            enabled = enabled,
            singleLine = true,
            placeholder = { Text("Or type a custom answer…", style = MaterialTheme.typography.bodyMedium.copy(color = ThreadPalette.TextTertiary)) },
            textStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 15.sp, color = ThreadPalette.Text),
            colors = promptFieldColors(luminous),
            shape = RoundedCornerShape(10.dp),
            modifier = Modifier.fillMaxWidth().tagged(Tags.Worker.PROMPT_CUSTOM),
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ExitSpecPromptBody(
    prompt: ThreadInteractivePrompt.ExitSpecMode,
    luminous: LuminousComposerPalette?,
    enabled: Boolean,
    submitting: Boolean,
    onReply: (String, String, DaemonPromptReplyPayload) -> Unit,
) {
    var feedback by remember(prompt.requestId) { mutableStateOf("") }
    val accent = luminous?.hi ?: Palette.Accent

    Column(Modifier.fillMaxWidth().tagged(Tags.Worker.PROMPT_SPEC), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PromptHeaderChip("Spec Proposal", luminous, accent)
            prompt.planPath?.takeIf { it.isNotBlank() }?.let { path ->
                Text(
                    path.substringAfterLast('/'),
                    style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, color = ThreadPalette.TextTertiary),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        prompt.title?.takeIf { it.isNotBlank() }?.let { title ->
            Text(title, style = MaterialTheme.typography.titleMedium.copy(color = ThreadPalette.Text))
        }
        if (prompt.plan.isNotBlank()) {
            val previewShape = RoundedCornerShape(10.dp)
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(max = 220.dp)
                    .clip(previewShape)
                    .background(if (luminous != null) luminous.surface.copy(alpha = 0.6f) else ThreadPalette.Bg)
                    .border(1.dp, luminous?.hi?.copy(alpha = 0.16f) ?: ThreadPalette.Border, previewShape)
                    .verticalScroll(rememberScrollState())
                    .padding(10.dp),
            ) {
                MarkdownText(prompt.plan, Modifier.fillMaxWidth(), surface = if (luminous != null) luminous.surface else ThreadPalette.Bg)
            }
        }
        OutlinedTextField(
            value = feedback,
            onValueChange = { feedback = it },
            enabled = enabled,
            maxLines = 3,
            placeholder = { Text("Feedback or changes to request (optional)…", style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextTertiary)) },
            textStyle = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text),
            colors = promptFieldColors(luminous),
            shape = RoundedCornerShape(10.dp),
            modifier = Modifier.fillMaxWidth().tagged(Tags.Worker.PROMPT_FEEDBACK),
        )
        FlowRow(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            PromptSecondaryButton("Cancel", luminous, enabled, Tags.Worker.PROMPT_CANCEL) {
                onReply(prompt.requestId, "permission", DaemonPromptReplyPayload.Permission(selectedOption = "cancel"))
            }
            if (feedback.isNotBlank()) {
                PromptSecondaryButton("Revise", luminous, enabled, Tags.Worker.promptPermOption("revise"), color = Palette.Warning) {
                    onReply(
                        prompt.requestId,
                        "permission",
                        DaemonPromptReplyPayload.Permission(selectedOption = "cancel", comment = feedback.trim()),
                    )
                }
            }
            PromptSecondaryButton("Proceed once", luminous, enabled, Tags.Worker.promptPermOption("proceed_once")) {
                onReply(
                    prompt.requestId,
                    "permission",
                    DaemonPromptReplyPayload.Permission(
                        selectedOption = "proceed_once",
                        comment = feedback.trim().takeIf { it.isNotEmpty() },
                    ),
                )
            }
            PromptPrimaryButton(
                label = "Approve & Build",
                luminous = luminous,
                enabled = enabled,
                loading = submitting,
                tag = Tags.Worker.PROMPT_SUBMIT,
            ) {
                onReply(
                    prompt.requestId,
                    "permission",
                    DaemonPromptReplyPayload.Permission(
                        selectedOption = "proceed_auto_run",
                        comment = feedback.trim().takeIf { it.isNotEmpty() },
                    ),
                )
            }
        }
    }
}

@Composable
private fun PickOptionsPromptBody(
    prompt: ThreadInteractivePrompt.PickOptions,
    luminous: LuminousComposerPalette?,
    enabled: Boolean,
    submitting: Boolean,
    onReply: (String, String, DaemonPromptReplyPayload) -> Unit,
) {
    var search by remember(prompt.requestId) { mutableStateOf(prompt.initialSearch.orEmpty()) }
    val selected = remember(prompt.requestId) {
        mutableStateListOf<String>().apply { addAll(prompt.preselectedIds) }
    }
    val accent = luminous?.hi ?: Palette.Accent
    val filtered = remember(prompt.rows, search) {
        val q = search.trim().lowercase()
        if (q.isEmpty()) prompt.rows
        else prompt.rows.filter { r ->
            r.label.lowercase().contains(q) || (r.detail?.lowercase()?.contains(q) == true)
        }
    }

    Column(Modifier.fillMaxWidth().tagged(Tags.Worker.PROMPT_PICK), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PromptHeaderChip(if (prompt.multi) "Select options" else "Choose option", luminous, accent)
        Text(prompt.title, style = MaterialTheme.typography.titleSmall.copy(color = ThreadPalette.Text))
        prompt.hint?.takeIf { it.isNotBlank() }?.let { hint ->
            Text(hint, style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextSecondary))
        }
        if (prompt.rows.size > 4 || !prompt.initialSearch.isNullOrBlank()) {
            OutlinedTextField(
                value = search,
                onValueChange = { search = it },
                enabled = enabled,
                singleLine = true,
                leadingIcon = { Icon(OfficeIcons.Search, null, Modifier.size(15.dp), tint = ThreadPalette.TextTertiary) },
                placeholder = { Text("Filter options…", style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextTertiary)) },
                textStyle = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.Text),
                colors = promptFieldColors(luminous),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth().tagged(Tags.Worker.PROMPT_SEARCH),
            )
        }
        Column(
            Modifier.fillMaxWidth().heightIn(max = 220.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (filtered.isEmpty()) {
                Text(
                    prompt.emptyText ?: "No matching options",
                    style = MaterialTheme.typography.bodySmall.copy(color = ThreadPalette.TextTertiary),
                    modifier = Modifier.padding(vertical = 8.dp),
                )
            } else {
                for (row in filtered) {
                    val isSel = row.id in selected
                    val shape = RoundedCornerShape(10.dp)
                    val rowBg = if (isSel) accent.copy(alpha = 0.14f) else if (luminous != null) luminous.surface.copy(alpha = 0.5f) else ThreadPalette.SurfaceHover
                    val rowBorder = if (isSel) accent.copy(alpha = 0.65f) else luminous?.hi?.copy(alpha = 0.14f) ?: ThreadPalette.Border
                    val clickMod = if (prompt.multi) {
                        Modifier.toggleable(isSel, enabled = enabled, role = Role.Checkbox) {
                            if (isSel) selected.remove(row.id) else selected.add(row.id)
                        }
                    } else {
                        Modifier.selectable(isSel, enabled = enabled, role = Role.RadioButton) {
                            selected.clear()
                            selected.add(row.id)
                        }
                    }
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(shape)
                            .background(rowBg)
                            .border(1.dp, rowBorder, shape)
                            .then(clickMod)
                            .tagged(Tags.Worker.promptPickRow(row.id))
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (prompt.multi) {
                            Checkbox(checked = isSel, onCheckedChange = null, enabled = enabled, colors = CheckboxDefaults.colors(checkedColor = accent))
                        } else {
                            RadioButton(selected = isSel, onClick = null, enabled = enabled, colors = RadioButtonDefaults.colors(selectedColor = accent))
                        }
                        Column(Modifier.weight(1f)) {
                            Text(row.label, style = MaterialTheme.typography.bodyMedium.copy(color = ThreadPalette.Text))
                            row.detail?.takeIf { it.isNotBlank() }?.let { d ->
                                Text(d, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = ThreadPalette.TextSecondary))
                            }
                        }
                    }
                }
            }
        }
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PromptSecondaryButton("Cancel", luminous, enabled, Tags.Worker.PROMPT_CANCEL) {
                onReply(prompt.requestId, "pick_options", DaemonPromptReplyPayload.PickOptions(cancelled = true))
            }
            PromptPrimaryButton(
                label = "Submit",
                luminous = luminous,
                enabled = enabled && selected.isNotEmpty(),
                loading = submitting,
                tag = Tags.Worker.PROMPT_SUBMIT,
            ) {
                onReply(prompt.requestId, "pick_options", DaemonPromptReplyPayload.PickOptions(selectedIds = selected.toList()))
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ToolPermissionPromptBody(
    prompt: ThreadInteractivePrompt.ToolPermission,
    luminous: LuminousComposerPalette?,
    enabled: Boolean,
    submitting: Boolean,
    onReply: (String, String, DaemonPromptReplyPayload) -> Unit,
) {
    Column(Modifier.fillMaxWidth().tagged(Tags.Worker.PROMPT_PERMISSION), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PromptHeaderChip("Permission · ${prompt.toolName.ifBlank { "Tool" }}", luminous, Palette.Warning)
        prompt.summary?.takeIf { it.isNotBlank() }?.let { summary ->
            Text(summary, style = MaterialTheme.typography.bodyMedium.copy(color = ThreadPalette.Text))
        }
        val detail = prompt.command?.takeIf { it.isNotBlank() } ?: prompt.filePath?.takeIf { it.isNotBlank() }
        if (detail != null) {
            val codeShape = RoundedCornerShape(8.dp)
            Text(
                detail,
                style = LocalOfficeType.current.monoBody.copy(fontSize = 12.sp, color = ThreadPalette.Text),
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(codeShape)
                    .background(if (luminous != null) luminous.surface.copy(alpha = 0.65f) else ThreadPalette.Bg)
                    .border(1.dp, luminous?.hi?.copy(alpha = 0.16f) ?: ThreadPalette.Border, codeShape)
                    .padding(10.dp),
            )
        }
        val outcomes = prompt.options.takeIf { it.isNotEmpty() } ?: listOf("proceed_once", "proceed_always", "proceed_auto_run", "cancel")
        FlowRow(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for (outcome in outcomes) {
                val label = permissionLabel(outcome)
                if (outcome == "proceed_once") {
                    PromptPrimaryButton(label, luminous, enabled, submitting, Tags.Worker.promptPermOption(outcome)) {
                        onReply(prompt.requestId, "permission", DaemonPromptReplyPayload.Permission(selectedOption = outcome))
                    }
                } else {
                    PromptSecondaryButton(
                        label = label,
                        luminous = luminous,
                        enabled = enabled,
                        tag = Tags.Worker.promptPermOption(outcome),
                        color = if (outcome == "cancel") Palette.Danger else ThreadPalette.Text,
                    ) {
                        onReply(prompt.requestId, "permission", DaemonPromptReplyPayload.Permission(selectedOption = outcome))
                    }
                }
            }
        }
    }
}

private fun permissionLabel(outcome: String): String = when (outcome) {
    "proceed_once" -> "Approve once"
    "proceed_always" -> "Approve always"
    "proceed_auto_run" -> "Auto-run"
    "proceed_auto_run_low" -> "Auto (Low)"
    "proceed_auto_run_medium" -> "Auto (Medium)"
    "proceed_auto_run_high" -> "Auto (High)"
    "proceed_edit" -> "Edit"
    "cancel" -> "Cancel"
    else -> outcome.replace('_', ' ').replaceFirstChar { it.uppercaseChar() }
}
