package ai.factory.droidoffice.ui.worker

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.factory.droidoffice.core.ClientMsg
import ai.factory.droidoffice.core.ORCHESTRATOR_ID
import ai.factory.droidoffice.core.SlashCommands
import ai.factory.droidoffice.core.Tags
import ai.factory.droidoffice.core.ThreadCompose
import ai.factory.droidoffice.core.ThreadQueue
import ai.factory.droidoffice.core.WorkerInfo
import ai.factory.droidoffice.core.WorkspaceMention
import ai.factory.droidoffice.net.ThreadFiles
import ai.factory.droidoffice.ui.LocalGraph
import ai.factory.droidoffice.ui.LocalSnackbar
import ai.factory.droidoffice.ui.components.Spinner
import ai.factory.droidoffice.ui.components.tagged
import ai.factory.droidoffice.ui.theme.LocalOfficeType
import ai.factory.droidoffice.ui.theme.OfficeIcons
import ai.factory.droidoffice.ui.theme.Palette
import ai.factory.droidoffice.ui.theme.ThreadPalette
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/** A picture attached to the next prompt: kept on the office's machine once [id] is set. */
private class Attachment(val thumb: ImageBitmap?) {
    var id by mutableStateOf<String?>(null)
}

/** The kinds of picture the office takes with a prompt (src/shared/drops.ts PROMPT_IMAGE_TYPES), and its limits. */
internal val IMAGE_TYPES = setOf("image/png", "image/jpeg", "image/gif", "image/webp")
internal const val MAX_BYTES = 25 * 1024 * 1024
private const val MAX_IMAGES = 10

@Composable
fun Composer(
    w: WorkerInfo,
    draft: String? = null,
    visible: Boolean = true,
    focusRequest: Int = 0,
    intercept: ((prompt: String, queue: Boolean) -> Boolean)? = null,
    thread: Boolean = false,
    onArtwork: Boolean = false,
    queueState: ThreadQueue? = null,
    onQueued: () -> Unit = {},
    /** After the office took a message from here, queued or not, with what was sent. */
    onSent: (prompt: String, queue: Boolean) -> Unit = { _, _ -> },
    connected: Boolean = true,
    onStop: (() -> Unit)? = null,
    /** Nothing sent would reach the worker (a cloud worker's session is gone): Send is off, the draft stays. */
    blocked: Boolean = false,
    /** Replaces the draft with [fill] and focuses it, as an example prompt does, then calls [onFilled] so the same text isn't put in again over what is typed next. */
    fill: String? = null,
    onFilled: () -> Unit = {},
    /** Text selected in the Thread to quote at the cursor, then [onQuoted] once it is in the draft. */
    quote: String? = null,
    onQuoted: () -> Unit = {},
    /** This conversation's prompts, newest first: Up and Down on a hardware keyboard walk them. */
    prompts: List<String> = emptyList(),
    queuePanel: ThreadQueue.Panel = ThreadQueue.Panel.EMPTY,
    onQueueAction: ((action: String, item: ThreadQueue.Panel.Item) -> Unit)? = null,
    /** Height left for this composer above the keyboard, after the header and quick keys. Null keeps the fixed line caps. */
    maxHeight: Dp? = null,
) {
    val graph = LocalGraph.current
    val snackbar = LocalSnackbar.current
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    var value by rememberSaveable(w.id, stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue(draft.orEmpty(), TextRange(draft.orEmpty().length))) }
    val text = value.text
    // Large pastes wait in the draft as tokens shown as chips; the message sent carries their text.
    val pastes = remember(w.id) { mutableStateListOf<ThreadCompose.PastedText>() }
    var pasteSeq by remember(w.id) { mutableIntStateOf(0) }
    // Why the last Send was held back (over the office's prompt limit), until the draft changes.
    var told by remember(w.id) { mutableStateOf<String?>(null) }
    // Where Up and Down are in [prompts], and the draft they started from.
    var recallAt by remember(w.id) { mutableIntStateOf(-1) }
    var recallDraft by remember(w.id) { mutableStateOf("") }
    fun edit(next: TextFieldValue) {
        if (next.text != value.text) {
            recallAt = -1
            told = null
            pastes.retainAll { next.text.contains(it.token) }
        }
        value = next
    }
    fun typed(next: TextFieldValue) {
        if (w.isShell) return edit(next)
        val paste = ThreadCompose.inserted(value.text, value.selection.start, value.selection.end, next.text, next.selection.end)
            ?.takeIf { ThreadCompose.isLargePaste(it.text) } ?: return edit(next)
        val held = ThreadCompose.pastedText(++pasteSeq, paste.text)
        pastes += held
        edit(TextFieldValue(value.text.replaceRange(paste.start, paste.end, held.token), TextRange(paste.start + held.token.length)))
    }
    // The built-in commands at once; the worker's skills and custom commands once its droid lists them.
    var slashList by remember(w.id) { mutableStateOf(SlashCommands.ALL) }
    LaunchedEffect(w.id, w.isShell, connected, visible) {
        if (!w.isShell && connected && visible) while (isActive) {
            graph.connection.slashCommands(w.id)?.let { slashList = SlashCommands.all(it) }
            delay(60_000)
        }
    }
    // While Droid is on a turn, Send steers it (Enter) and Queue holds the message for after the turn
    // (Ctrl+Enter), as Droid's own input box offers both.
    val queueable = !w.isShell && !w.isCloud && w.state.busy
    // `@` mentions of the worker's files, in the Thread of a Droid that works in a folder of this machine.
    val mentionable = thread && !w.isShell && !w.isCloud
    val mention = if (mentionable) WorkspaceMention.find(text, value.selection.end) else null
    val files = remember(w.id) { MentionFiles() }
    LaunchedEffect(w.id, mention?.query, connected) {
        val query = mention?.query ?: return@LaunchedEffect
        if (!connected) return@LaunchedEffect
        val d = graph.connection.data.value
        val floor = if (w.id == ORCHESTRATOR_ID) null else d.workerFloorId(w.id) ?: d.floorId
        if (!files.fresh(workerNowMillis())) {
            graph.connection.threadFiles(floor, w.id, "")?.let { files.keep(it, workerNowMillis()) }
        }
        // The office lists at most 5,000 paths at once: past that, it ranks the rest for the query itself.
        if (query.isNotEmpty() && files.base?.truncated == true && files.filtered?.first != query) {
            delay(150)
            graph.connection.threadFiles(floor, w.id, query)?.let { files.filtered = query to it }
        }
    }
    val mentionItems = remember(mention?.query, files.base, files.filtered) {
        val query = mention?.query ?: return@remember emptyList()
        val base = files.base ?: return@remember emptyList()
        val source = files.filtered?.takeIf { query.isNotEmpty() && base.truncated && it.first == query }?.second ?: base
        WorkspaceMention.rank(source.files, source.dirs, query)
    }
    val images = remember(w.id) { mutableStateListOf<Attachment>() }
    val uploading = images.any { it.id == null }
    // With the keyboard up the field stays short and scrolls. A short landscape screen shortens it further so the send row stays on screen.
    val ime = WindowInsets.ime.getBottom(LocalDensity.current) > 0
    val budget = maxHeight?.let { ComposerBudget.fit(it.value, LocalDensity.current.fontScale, ime, w.isShell) }
    val messageLines = budget?.lines ?: if (w.isShell) 1 else if (ime) ComposerBudget.IME_LINES else ComposerBudget.REST_LINES
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(visible, focusRequest) {
        if (visible && focusRequest > 0) {
            focus.requestFocus()
            keyboard?.show()
        }
    }
    LaunchedEffect(visible, fill) {
        if (visible && fill != null) {
            onFilled()
            edit(TextFieldValue(fill, selection = TextRange(fill.length)))
            focus.requestFocus()
            keyboard?.show()
        }
    }
    LaunchedEffect(visible, quote) {
        if (visible && quote != null) {
            onQuoted()
            val next = ThreadCompose.insertQuote(value.text, value.selection.start, value.selection.end, quote) ?: return@LaunchedEffect
            edit(TextFieldValue(next.value, selection = TextRange(next.cursor)))
            focus.requestFocus()
            keyboard?.show()
        }
    }

    val pickPictures = rememberPicturePicker(MAX_IMAGES) { choices ->
        val room = MAX_IMAGES - images.size
        if (choices.size > room) scope.launch { snackbar.showSnackbar("A prompt carries $MAX_IMAGES pictures at most") }
        for (load in choices.take(room)) {
            scope.launch {
                val picture = load()
                if (picture == null) {
                    snackbar.showSnackbar("That picture couldn't be read")
                    return@launch
                }
                if (images.size >= MAX_IMAGES) return@launch
                val a = Attachment(picture.thumb)
                images += a
                graph.connection.stageImage(picture.name, picture.type, picture.bytes, w.id)
                    .onSuccess { id -> if (a in images) a.id = id else graph.connection.unstageImage(id, w.id) }
                    .onFailure { e ->
                        images -= a
                        snackbar.showSnackbar(e.message ?: "The picture couldn't be attached")
                    }
            }
        }
    }

    LaunchedEffect(images.size) {
        if (images.isEmpty() && told == "Pictures are not available to SSH workers yet") told = null
    }

    fun send(queue: Boolean) {
        val prompt = ThreadCompose.expandPastes(text, pastes).trim()
        if (w.isSsh && images.isNotEmpty()) {
            told = "Pictures are not available to SSH workers yet"
            return
        }
        if ((prompt.isEmpty() && images.isEmpty()) || uploading) return
        ThreadCompose.tooLong(prompt)?.let {
            told = it
            return
        }
        // The draft and pictures stay as they are for whatever took the prompt instead.
        if (intercept?.invoke(prompt, queue) == true) return
        // Offline, Send is off: a message held for the reconnect would land later, unseen, maybe
        // into a different turn. The draft stays until the owner sends it again.
        if (!connected || blocked) return
        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
        val ids = images.mapNotNull { it.id }
        // Without a loaded history fence, no old matching message can prove delivery of this send.
        val after = queueState?.sequence?.takeIf { it >= 0 } ?: Long.MAX_VALUE
        if (graph.connection.send(ClientMsg.prompt(w.id, prompt, ids, queue))) {
            if (queueState != null && (queue || w.state.busy)) {
                val group = if (queue || w.isCloud) ai.factory.droidoffice.core.DroidQueue.Group.Queued else ai.factory.droidoffice.core.DroidQueue.Group.Steering
                queueState.sent(prompt, ids.isNotEmpty(), after, group = group)
                onQueued()
            }
            value = TextFieldValue("")
            pastes.clear()
            images.clear()
            onSent(prompt, queue)
        } else scope.launch { snackbar.showSnackbar("Couldn't reach the office. Nothing was sent; your message is still here.") }
    }

    // Keep the composer's state and upload launcher alive while the terminal takes the keyboard.
    if (!visible) return
    val artwork = Palette.artwork
    val luminous = artwork?.luminous
    val themed = onArtwork || artwork != null
    var inputFocused by remember(w.id) { mutableStateOf(false) }
    var wasBusy by remember(w.id) { mutableStateOf(w.state.busy) }
    var justAnswered by remember(w.id) { mutableStateOf(false) }
    LaunchedEffect(w.id, w.state.busy) {
        if (w.state.busy) {
            justAnswered = false
        } else if (wasBusy) {
            justAnswered = true
            delay(320)
            justAnswered = false
        }
        wasBusy = w.state.busy
    }
    val cadence = when {
        w.state.busy -> LuminousCadence.Thinking
        justAnswered -> LuminousCadence.Ready
        inputFocused -> LuminousCadence.Focused
        else -> LuminousCadence.Idle
    }
    val cardRadius = if (luminous != null) 26.dp else 24.dp
    val cardShape = RoundedCornerShape(cardRadius)
    val cardBg = when {
        luminous != null -> Color.Transparent
        themed -> Palette.SurfaceRaised.copy(alpha = if (onArtwork) .88f else 1f)
        thread -> ThreadPalette.SurfaceHover
        else -> Palette.SurfaceRaised
    }
    val cardBorder = if (themed) Palette.BorderStrong else if (thread) ThreadPalette.BorderStrong else Palette.BorderStrong
    val primaryInk = if (themed) Palette.Text else if (thread) ThreadPalette.Text else Palette.Text
    val tertiaryInk = if (themed) Palette.TextTertiary else if (thread) ThreadPalette.TextTertiary else Palette.TextTertiary
    val buttonFill = when {
        luminous != null -> primaryInk.copy(alpha = 0.055f)
        themed -> Palette.SurfaceHigh.copy(alpha = if (onArtwork) .85f else 1f)
        thread -> ThreadPalette.SurfaceHigh
        else -> Palette.SurfaceHigh
    }
    val buttonBorder = when {
        luminous != null -> primaryInk.copy(alpha = 0.16f)
        themed -> Palette.Border
        thread -> ThreadPalette.BorderStrong
        else -> Palette.Border
    }
    val accentInk = if (luminous != null) {
        luminousContrastInk(luminous.surface, luminous.core)
    } else {
        val accentLum = Palette.Accent.luminance()
        val bgLum = Palette.Bg.luminance()
        val bgContrast = (maxOf(accentLum, bgLum) + 0.05f) / (minOf(accentLum, bgLum) + 0.05f)
        val whiteContrast = 1.05f / (accentLum + 0.05f)
        if (bgContrast >= whiteContrast) Palette.Bg else Color.White
    }
    val controlSize = 38.dp
    val thumb = RoundedCornerShape(12.dp)
    // On a wide screen the Thread's composer keeps to the conversation's reading width.
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
    Column(Modifier.then(if (thread) Modifier.widthIn(max = READING_WIDTH + 24.dp) else Modifier).fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = if (compactWorkerWindow) 6.dp else 10.dp)) {
        val mentions = if (mention != null) mentionItems else emptyList()
        AnimatedVisibility(mention != null) {
            MentionMenu(mentions, searching = connected && files.base == null) { item ->
                val q = WorkspaceMention.find(value.text, value.selection.end) ?: mention ?: return@MentionMenu
                val next = WorkspaceMention.apply(value.text, q.start, q.end, item.path)
                edit(TextFieldValue(next.value, selection = TextRange(next.cursor)))
                focus.requestFocus()
            }
        }
        val slashQuery = if (!w.isShell && !w.isCloud && mention == null && value.selection.collapsed) SlashCommands.find(text, value.selection.end) else null
        val suggestions = if (slashQuery != null) SlashCommands.suggestions(text, slashList, value.selection.end) else emptyList()
        AnimatedVisibility(suggestions.isNotEmpty()) {
            SlashMenu(suggestions, thread, w.state.busy && slashQuery?.atStart == true) { c ->
                val q = SlashCommands.find(value.text, value.selection.end) ?: slashQuery ?: return@SlashMenu
                val next = SlashCommands.apply(value.text, q.start, q.end, c.name)
                edit(TextFieldValue(next.value, selection = TextRange(next.cursor)))
                focus.requestFocus()
            }
        }
        told?.let {
            Text(
                it, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp, color = Palette.Warning),
                modifier = Modifier.padding(start = 6.dp, end = 6.dp, bottom = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }.tagged(Tags.Worker.COMPOSER_TOO_LONG),
            )
        }
        // Offline, the screen's one notice under the header says Send is off (Tags.Worker.COMPOSER_OFFLINE).
        val hint = when {
            w.isShell -> "Run a command…"
            w.id == ORCHESTRATOR_ID && w.sessionId == null -> "Tell the Orchestrator what you want done…"
            queueable -> "Send follow-up · or queue for later"
            // Factory holds a message sent mid-turn until the turn is over.
            w.isCloud && w.state.busy -> "Message ${w.name} for after this turn…"
            thread -> "Type your message..."
            else -> "Reply to ${w.name}…"
        }
        val ready = (text.isNotBlank() || images.isNotEmpty()) && !uploading && connected && !blocked
        val expandedText = if (pastes.isEmpty()) text else ThreadCompose.expandPastes(text, pastes)
        val canQueue = ready && SlashCommands.canQueue(expandedText)
        val keys = Modifier.onPreviewKeyEvent { event ->
            if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            when {
                event.key == Key.Escape && onStop != null -> {
                    haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                    onStop()
                    true
                }
                (event.key == Key.DirectionUp || event.key == Key.DirectionDown) && !event.isShiftPressed && !event.isCtrlPressed && !event.isAltPressed && !event.isMetaPressed && value.selection.collapsed -> {
                    val up = event.key == Key.DirectionUp
                    val draft = if (recallAt < 0) value.text else recallDraft
                    val next = ThreadCompose.recall(prompts, recallAt, up, value.text, value.selection.end, draft) ?: return@onPreviewKeyEvent false
                    recallDraft = draft
                    value = TextFieldValue(next.text, TextRange(next.text.length))
                    recallAt = next.index
                    true
                }
                event.key == Key.Enter && !event.isShiftPressed -> {
                    if (event.isCtrlPressed && queueable) {
                        if (canQueue) send(true)
                    } else send(false)
                    true
                }
                else -> false
            }
        }
        val live = ThreadCompose.livePastes(text, pastes)
        val inputField: @Composable (Modifier) -> Unit = { boxMod ->
            Box(boxMod, contentAlignment = Alignment.CenterStart) {
                if (text.isEmpty()) Text(
                    hint,
                    style = MaterialTheme.typography.bodyLarge,
                    color = if (themed) Palette.TextSecondary else tertiaryInk,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.clearAndSetSemantics {},
                )
                BasicTextField(
                    value = value,
                    onValueChange = ::typed,
                    textStyle = if (w.isShell) LocalOfficeType.current.monoBody.copy(fontSize = 15.sp, color = primaryInk) else MaterialTheme.typography.bodyLarge.copy(color = primaryInk),
                    cursorBrush = SolidColor(Palette.Accent),
                    singleLine = w.isShell,
                    maxLines = messageLines,
                    keyboardOptions = if (w.isShell) {
                        KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Send)
                    } else {
                        KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
                    },
                    keyboardActions = KeyboardActions(onSend = { send(false) }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).onFocusChanged { inputFocused = it.isFocused }.then(keys).semantics { contentDescription = hint.removeSuffix("…") }.tagged(Tags.Worker.INPUT),
                )
            }
        }
        val sendButton: @Composable () -> Unit = {
            val sendBgModifier = when {
                ready && luminous != null -> Modifier
                    .drawBehind {
                        val r = size.maxDimension * 0.85f
                        drawCircle(
                            brush = Brush.radialGradient(
                                0f to luminous.core.copy(alpha = 0.42f),
                                1f to Color.Transparent,
                                radius = r,
                            ),
                            radius = r,
                        )
                    }
                    .clip(CircleShape)
                    .background(Brush.linearGradient(listOf(luminous.core, luminous.mid, luminous.hi)))
                    .border(1.dp, Color.White.copy(alpha = 0.28f), CircleShape)
                ready -> Modifier.clip(CircleShape).background(Palette.Accent)
                else -> Modifier.clip(CircleShape).background(buttonFill).border(1.dp, buttonBorder, CircleShape)
            }
            Box(
                Modifier.size(controlSize)
                    .then(sendBgModifier)
                    .clickable(enabled = ready) { send(false) }
                    .tagged(Tags.Worker.SEND),
                contentAlignment = Alignment.Center,
            ) {
                Icon(OfficeIcons.ArrowUp, if (queueable) "Send now" else "Send", Modifier.size(19.dp), tint = if (ready) accentInk else tertiaryInk)
            }
        }
        val capsuleModifier = if (luminous != null) {
            Modifier.fillMaxWidth()
                .luminousComposerShell(luminous, cadence, cornerRadius = cardRadius, onArtwork = onArtwork)
                .clip(cardShape)
        } else {
            Modifier.fillMaxWidth().clip(cardShape).background(cardBg).border(1.dp, cardBorder, cardShape)
        }
        val room = maxHeight?.takeIf { it >= ComposerBudget.SEND_ROW_DP.dp }
        Column(capsuleModifier.then(room?.let { Modifier.heightIn(max = it) } ?: Modifier)) {
            if (thread && !queuePanel.isEmpty) {
                ComposerQueue(
                    panel = queuePanel,
                    connected = connected,
                    onClear = {
                        val cleared = graph.connection.send(ClientMsg.queueAction(w.id, "clear"))
                        if (cleared) {
                            queueState?.clear()
                            onQueued()
                        } else {
                            scope.launch { snackbar.showSnackbar("Couldn't reach the office. The queue is unchanged.") }
                        }
                    },
                    onAction = onQueueAction,
                )
                Box(Modifier.fillMaxWidth().height(1.dp).background(ThreadPalette.Border))
            }
            AnimatedVisibility(images.isNotEmpty()) {
                Row(
                    Modifier.horizontalScroll(rememberScrollState()).padding(start = 14.dp, end = 14.dp, top = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    images.forEachIndexed { i, a ->
                        Box(Modifier.size(56.dp).clip(thumb).border(1.dp, cardBorder, thumb)) {
                            a.thumb?.let { Image(it, "Image ${i + 1}", Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                            if (a.id == null) Box(Modifier.fillMaxSize().background(Color(0x99000000)), contentAlignment = Alignment.Center) { Spinner(Modifier.size(16.dp)) }
                            Text(
                                "${i + 1}",
                                style = LocalOfficeType.current.eyebrow.copy(fontSize = 9.sp, color = Color.White),
                                modifier = Modifier.align(Alignment.BottomStart).padding(4.dp).background(Color(0xCC000000), RoundedCornerShape(4.dp)).padding(horizontal = 4.dp),
                            )
                            Box(
                                Modifier.align(Alignment.TopEnd).padding(4.dp).size(18.dp).clip(CircleShape).background(Color(0xCC000000)).clickable {
                                    images -= a
                                    a.id?.let { graph.connection.unstageImage(it, w.id) }
                                }.tagged(Tags.Worker.removeImage(i + 1)),
                                contentAlignment = Alignment.Center,
                            ) { Icon(Icons.Default.Close, "Remove image ${i + 1}", Modifier.size(11.dp), tint = Color.White) }
                        }
                    }
                }
            }
            AnimatedVisibility(live.isNotEmpty()) {
                PasteChips(live, Modifier.padding(start = 14.dp, end = 14.dp, top = 10.dp)) { paste, replacement ->
                    ThreadCompose.replacePaste(value.text, paste, replacement)?.let { edit(TextFieldValue(it.value, selection = TextRange(it.cursor))) }
                    focus.requestFocus()
                }
            }
            if (w.isShell) {
                Row(
                    Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    inputField(Modifier.weight(1f).heightIn(min = controlSize).then(budget?.let { Modifier.heightIn(max = it.fieldMaxDp.dp) } ?: Modifier))
                    sendButton()
                }
            } else {
                inputField(
                    Modifier.fillMaxWidth()
                        .then(if (budget != null) Modifier.weight(1f, fill = false) else Modifier)
                        .then(budget?.let { Modifier.heightIn(max = it.fieldMaxDp.dp) } ?: Modifier)
                        .padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 6.dp)
                        .heightIn(min = 28.dp),
                )
                Row(
                    Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 4.dp, bottom = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (!w.isSsh) {
                        Box(
                            Modifier.size(controlSize)
                                .clip(CircleShape)
                                .background(buttonFill)
                                .border(1.dp, buttonBorder, CircleShape)
                                .clickable(onClick = pickPictures)
                                .tagged(Tags.Worker.ATTACH),
                            contentAlignment = Alignment.Center,
                        ) { Icon(OfficeIcons.Plus, "Attach pictures", Modifier.size(18.dp), tint = primaryInk) }
                    }
                    Spacer(Modifier.weight(1f))
                    if (queueable) {
                        val queueBg = if (luminous != null) luminous.hi.copy(alpha = if (canQueue) 0.11f else 0.05f) else buttonFill
                        val queueBorder = if (luminous != null) luminous.hi.copy(alpha = if (canQueue) 0.34f else 0.16f) else if (canQueue) cardBorder else buttonBorder
                        Box(
                            Modifier.height(controlSize)
                                .clip(CircleShape)
                                .background(queueBg)
                                .border(1.dp, queueBorder, CircleShape)
                                .clickable(enabled = canQueue, role = Role.Button, onClickLabel = "Queue for after this turn") { send(true) }
                                .semantics { contentDescription = "Queue for after this turn" }
                                .tagged(Tags.Worker.QUEUE_SEND)
                                .padding(horizontal = 14.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                "Queue",
                                style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp, color = if (canQueue) primaryInk else tertiaryInk),
                            )
                        }
                    }
                    if (onStop != null) {
                        val stopDesc = if (thread) "Stop agent" else "Stop turn"
                        val stopBgModifier = if (luminous != null && connected) {
                            Modifier
                                .background(Brush.linearGradient(listOf(luminous.stop.copy(alpha = 0.22f), luminous.stopHi.copy(alpha = 0.12f))))
                                .border(1.dp, luminous.stop.copy(alpha = 0.48f), CircleShape)
                        } else {
                            Modifier
                                .background(if (connected) (if (thread && !themed) ThreadPalette.StopFill else buttonFill) else buttonFill)
                                .border(1.dp, cardBorder, CircleShape)
                        }
                        val stopMarkTint = when {
                            !connected -> tertiaryInk
                            luminous != null -> luminous.stopHi
                            thread && !themed -> ThreadPalette.StopMark
                            else -> primaryInk
                        }
                        Box(
                            Modifier.size(controlSize)
                                .clip(CircleShape)
                                .then(stopBgModifier)
                                .clickable(enabled = connected, role = Role.Button, onClickLabel = stopDesc) {
                                    haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                                    onStop()
                                }
                                .semantics { contentDescription = stopDesc }
                                .tagged(Tags.Worker.STOP),
                            contentAlignment = Alignment.Center,
                        ) {
                            Box(
                                Modifier.size(11.dp).background(stopMarkTint, RoundedCornerShape(2.dp)),
                            )
                        }
                    }
                    sendButton()
                }
            }
        }
    }
    }
}


/**
 * Droid's slash commands that start with what's typed, over the composer: tapping one fills it in.
 * Each says what it does, whether it is one of the worker's skills or custom commands, and in the
 * Thread whether it opens in Raw TTY, where Droid shows its dialogs.
 */
@Composable
internal fun SlashMenu(commands: List<SlashCommands.Command>, thread: Boolean, busy: Boolean, onPick: (SlashCommands.Command) -> Unit) {
    val luminous = Palette.artwork?.luminous
    val shape = RoundedCornerShape(if (luminous != null) 20.dp else 4.dp)
    val menuBg = luminous?.surface?.copy(alpha = 0.94f) ?: Palette.Surface
    val menuBorder = luminous?.hi?.copy(alpha = 0.24f) ?: Palette.BorderStrong
    val listState = rememberLazyListState()
    LaunchedEffect(commands) { listState.scrollToItem(0) }
    Column(
        Modifier.fillMaxWidth().padding(bottom = 8.dp).clip(shape).background(menuBg).border(1.dp, menuBorder, shape)
            .tagged(Tags.Worker.SLASH_MENU).padding(vertical = 4.dp),
    ) {
        if (busy && thread) Text(
            "Slash commands run once this turn is over. Stop it to run one now.",
            style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = Palette.TextSecondary),
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
        )
        LazyColumn(Modifier.heightIn(max = 220.dp), state = listState) {
            itemsIndexed(commands, key = { _, c -> c.name }) { i, c ->
                if (i == 0 || commands[i - 1].source != c.source) {
                    Text(
                        when (c.source) {
                            SlashCommands.Source.Skill -> "Skills"
                            SlashCommands.Source.Command -> "Custom commands"
                            null -> "Built-in commands"
                        },
                        style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp, color = Palette.TextTertiary),
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
                Row(
                    Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Use /${c.name}") { onPick(c) }
                        .tagged(Tags.Worker.slash(c.name)).heightIn(min = 44.dp).padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "/${c.name}",
                        style = LocalOfficeType.current.monoBody.copy(fontSize = 13.sp, color = if (c.kind == SlashCommands.Kind.Blocked) Palette.TextTertiary else Palette.Text),
                        modifier = Modifier.widthIn(min = 120.dp),
                    )
                    Text(
                        c.description, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp, color = Palette.TextSecondary),
                        maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(start = 10.dp),
                    )
                    if (thread && c.kind == SlashCommands.Kind.Tty) Text(
                        "RAW TTY", style = LocalOfficeType.current.eyebrow.copy(fontSize = 9.sp, color = Palette.TextTertiary), modifier = Modifier.padding(start = 8.dp),
                    )
                    c.source?.let { source ->
                        Text(
                            if (source == SlashCommands.Source.Skill) "SKILL" else "COMMAND",
                            style = LocalOfficeType.current.eyebrow.copy(fontSize = 9.sp, color = Palette.TextTertiary), modifier = Modifier.padding(start = 8.dp),
                        )
                    }
                }
            }
        }
    }
}

/**
 * Large pastes held in the draft, over the composer: tapping one puts its text back in the draft in
 * place of its token, and its X removes it.
 */
@Composable
internal fun PasteChips(pastes: List<ThreadCompose.PastedText>, modifier: Modifier = Modifier.padding(bottom = 8.dp), onEdit: (ThreadCompose.PastedText, String) -> Unit) {
    val shape = RoundedCornerShape(4.dp)
    Row(
        modifier.horizontalScroll(rememberScrollState()).tagged(Tags.Worker.PASTES),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (paste in pastes) {
            val size = ThreadCompose.size(paste)
            Row(
                Modifier.height(36.dp).clip(shape).background(Palette.Surface).border(1.dp, Palette.BorderStrong, shape),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    Modifier.fillMaxHeight()
                        .clickable(role = Role.Button, onClickLabel = "Expand it into the message") { onEdit(paste, paste.text) }
                        .semantics { contentDescription = "Pasted text #${paste.id}, $size" }
                        .tagged(Tags.Worker.paste(paste.id))
                        .padding(start = 10.dp, end = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(OfficeIcons.File, null, tint = Palette.TextSecondary, modifier = Modifier.size(14.dp))
                    Text("Pasted text #${paste.id}", style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, color = Palette.Text), modifier = Modifier.padding(start = 8.dp))
                    Text(size, style = LocalOfficeType.current.monoBody.copy(fontSize = 11.sp, color = Palette.TextTertiary), modifier = Modifier.padding(start = 8.dp))
                }
                Box(
                    Modifier.fillMaxHeight().width(32.dp)
                        .clickable(role = Role.Button, onClickLabel = "Remove pasted text #${paste.id}") { onEdit(paste, "") }
                        .tagged(Tags.Worker.removePaste(paste.id)),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Default.Close, "Remove pasted text #${paste.id}", Modifier.size(12.dp), tint = Palette.TextSecondary) }
            }
        }
    }
}

/** A worker's or floor's workspace listing for `@` mentions, kept for ten seconds as the web composer keeps it. */
internal class MentionFiles {
    var base by mutableStateOf<ThreadFiles?>(null)
        private set
    private var at = 0L
    /** The office's own ranking for one query, when [base] is cut short. */
    var filtered by mutableStateOf<Pair<String, ThreadFiles>?>(null)

    fun fresh(now: Long) = base != null && now - at < FILES_TTL_MS

    fun keep(files: ThreadFiles, now: Long) {
        base = files
        at = now
        filtered = null
    }
}

private const val FILES_TTL_MS = 10_000L

/**
 * The worker's files and folders for the `@` mention being typed, over the composer: tapping a file
 * puts `@path ` in the draft, and tapping a folder puts `@folder/` there to keep narrowing.
 */
@Composable
internal fun MentionMenu(items: List<WorkspaceMention.Item>, searching: Boolean, onPick: (WorkspaceMention.Item) -> Unit) {
    val luminous = Palette.artwork?.luminous
    val shape = RoundedCornerShape(if (luminous != null) 20.dp else 4.dp)
    val menuBg = luminous?.surface?.copy(alpha = 0.94f) ?: Palette.Surface
    val menuBorder = luminous?.hi?.copy(alpha = 0.24f) ?: Palette.BorderStrong
    val listState = rememberLazyListState()
    LaunchedEffect(items) { listState.scrollToItem(0) }
    Column(
        Modifier.fillMaxWidth().padding(bottom = 8.dp).clip(shape).background(menuBg).border(1.dp, menuBorder, shape)
            .tagged(Tags.Worker.MENTION_MENU).padding(vertical = 4.dp),
    ) {
        Text("Files", style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp, color = Palette.TextTertiary), modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
        if (items.isEmpty()) {
            Text(
                if (searching) "Searching files" else "No files or integrations found",
                style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp, color = Palette.TextSecondary),
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            )
            return@Column
        }
        LazyColumn(Modifier.heightIn(max = 220.dp), state = listState) {
            items(items, key = { it.path }) { item ->
                val dir = item.kind == WorkspaceMention.Kind.Dir
                Row(
                    Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Mention ${item.path}") { onPick(item) }
                        .tagged(Tags.Worker.mention(item.path)).heightIn(min = 44.dp).padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(if (dir) OfficeIcons.Folder else OfficeIcons.File, null, tint = Palette.TextSecondary, modifier = Modifier.size(15.dp))
                    Text(
                        item.path,
                        style = LocalOfficeType.current.monoBody.copy(fontSize = 13.sp, color = Palette.Text),
                        maxLines = 1, overflow = TextOverflow.MiddleEllipsis, modifier = Modifier.weight(1f).padding(start = 10.dp),
                    )
                    Text(
                        if (dir) "FOLDER" else "FILE",
                        style = LocalOfficeType.current.eyebrow.copy(fontSize = 9.sp, color = Palette.TextTertiary), modifier = Modifier.padding(start = 8.dp),
                    )
                }
            }
        }
    }
}

/** How wide the Thread's conversation reads on a large screen: about eighty characters of message type. */
internal val READING_WIDTH = 768.dp

internal class Picture(val name: String, val type: String, val bytes: ByteArray, val thumb: ImageBitmap?)
internal typealias PictureLoader = suspend () -> Picture?
