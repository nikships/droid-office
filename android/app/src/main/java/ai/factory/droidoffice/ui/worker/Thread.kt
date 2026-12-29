package ai.factory.droidoffice.ui.worker
import ai.factory.droidoffice.core.*
import ai.factory.droidoffice.ui.*
import ai.factory.droidoffice.ui.asks.AskCard
import ai.factory.droidoffice.ui.components.*
import ai.factory.droidoffice.ui.theme.*
import ai.factory.droidoffice.ui.theme.artwork.artworkMotionEnabled
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.*
import androidx.compose.runtime.snapshots.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.*
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.*
import androidx.compose.ui.unit.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.*
import kotlinx.coroutines.*
@Composable internal fun InlineViewToggle(tty: Boolean, onTty: (Boolean) -> Unit) {
    val shape = RoundedCornerShape(4.dp)
    Row(if (themedPhoneWorker) Modifier else Modifier.background(Palette.Surface, shape).border(1.dp, Palette.Border, shape).padding(2.dp)) { InlineSegment("Thread", !tty, Tags.Worker.VIEW_THREAD) { onTty(false) }; InlineSegment("Raw TTY", tty, Tags.Worker.VIEW_TTY) { onTty(true) } }
}
@Composable private fun InlineSegment(text: String, on: Boolean, tag: String, onClick: () -> Unit) {
    Box(
        Modifier.clip(RoundedCornerShape(3.dp)).background(if (!on) Color.Transparent else if (themedPhoneWorker) Palette.AccentMuted else Palette.SurfaceHigh).clickable(role = Role.Tab, onClick = onClick).semantics { selected = on }.tagged(tag)
            .heightIn(min = if (compactWorkerWindow) PhoneStripHeight else 30.dp).padding(horizontal = if (compactWorkerWindow) 8.dp else 10.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text.uppercase(), style = LocalOfficeType.current.eyebrow.copy(color = if (on) Palette.Text else Palette.TextSecondary), maxLines = 1, softWrap = false) }
}
private const val UNREADABLE_MS = 1_500L
private const val LOADING_POLL_MS = 2_000L
private const val RECONCILE_POLL_MS = 15_000L
/** How long after it was hired a worker's prompt can still be all there is to its conversation. */
private const val HIRED_MS = 60_000L
private const val NEWER = "thread.newer"
private const val LIVE = "thread.live"
private const val TEAM = "thread.team"
private const val CARD_MS = 1_000L
private const val END = "thread.end"
private const val PLAN_BAR = "thread.plan.bar"
@Composable internal fun Thread(
    w: WorkerInfo,
    droidQueue: DroidQueue.PendingSnapshot?,
    ask: ThreadAsk?,
    canAnswer: Boolean,
    connected: Boolean,
    modifier: Modifier,
    queued: ThreadQueue,
    queueRevision: Int,
    queueReady: Boolean,
    onQueueChanged: () -> Unit,
    onTty: () -> Unit,
    followRequest: Int = 0,
    rawTty: Boolean = true,
    onOpenWorker: ((String) -> Unit)? = null,
    search: Boolean = false,
    onSearch: (Boolean) -> Unit = {},
    onQuote: (String) -> Unit = {},
    onRewind: ((entryId: String, restore: String, files: List<String>) -> Unit)? = null,
    rewinding: Boolean = false,
    rewindError: String? = null,
    onRewindCancel: () -> Unit = {},
    onQueuePanel: (ThreadQueue.Panel) -> Unit = {},
    feeds: ThreadFeeds = remember { ThreadFeeds() },
    onEntries: (List<ThreadEntry>) -> Unit = {},
    /** What the page shows of a turn, told in the same frame. */
    onTurn: (TurnSigns) -> Unit = {},
    onSide: (String?) -> Unit = {},
) {
    val graph = LocalGraph.current
    val connection = graph.connection
    val data by connection.data.collectAsStateWithLifecycle()
    val store by graph.store.snapshot.collectAsStateWithLifecycle()
    val effectiveFloor = data.workerFloorId(w.id) ?: data.floorId
    val floorScope = MissionControl.floorScope(effectiveFloor, w.id)
    val kept = "${data.officeId}/$floorScope/${w.id}/${w.createdAt}"
    val feed = remember(kept) { feeds.obtain(kept, w.id) }
    DisposableEffect(feed) { onDispose { feed.disconnected() } }
    var heard by remember(feed) { mutableStateOf(feed.state) }
    var polls by remember(feed) { mutableIntStateOf(0) }
    val life by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val visible = life.isAtLeast(Lifecycle.State.STARTED)
    val booting = w.kind == "agent" && !w.isCloud && w.lost == null && w.state == WorkerStatus.Starting
    val bootingNow by rememberUpdatedState(booting)
    val open = rememberSaveable(kept, saver = OpenSaver) { mutableStateMapOf() }
    val following = rememberSaveable(kept) { mutableStateOf(true) }
    val place = rememberSaveable(kept, saver = PlaceSaver) { Place() }
    val motion = artworkMotionEnabled()
    val density = LocalDensity.current
    val stage = remember(feed, density) { ThreadStage(LazyListState(), density, following) }
    stage.motion = motion
    stage.paths = LocalFilePreview.current != null
    val page = remember(stage, open) { ThreadPage(stage, open) }
    // A worker that was only just hired has a prompt before the office's first word about its conversation.
    var hired by remember(feed) { mutableStateOf<String?>(null) }
    if (hired == null && heard.rows.isEmpty() && (w.sessionId == null || booting || workerNowMillis() - w.createdAt < HIRED_MS)) hired = w.prompt?.trim()?.takeIf { it.isNotEmpty() }
    var hiredAs by remember(feed) { mutableStateOf<String?>(null) }
    if (hired != null && hiredAs == null && !heard.hasMore) hiredAs = heard.rows.firstOrNull { it is ThreadRow.Message && it.role == ThreadRole.User }?.id
    val allWorkers = remember(data) { data.allDeskWorkers }
    val workers by rememberUpdatedState(allWorkers)
    val roster by rememberUpdatedState(data)
    val folds by rememberUpdatedState(store.settings.groupToolSteps)
    fun handoff(d: ThreadDelegationMeta): ThreadHandoff? = (d.workerId?.let(roster::deskWorker) ?: d.workerName?.let { name -> workers.firstOrNull { it.name.equals(name, ignoreCase = true) } })?.let { ThreadHandoff(it.id, it.name) }
    fun build(s: ThreadState): List<ThreadItem> = ThreadList.reuse(stage.latest, if (s.support != ThreadSupport.Supported) emptyList() else ThreadList.build(ThreadList.Source(s.rows, s.entries.associateBy { it.id }, s.live, s.adopted, open::get, folds, hired?.takeUnless { s.hasMore }, hiredAs, ::handoff)))
    val latestEntries by rememberUpdatedState(onEntries)
    val latestTurn by rememberUpdatedState(onTurn)
    val latestSide by rememberUpdatedState(onSide)
    remember(stage) {
        stage.onShown = { s ->
            latestTurn(TurnSigns(shown = s.live?.phase != null || s.rows.any { it is ThreadRow.Turn && it.current }, coming = s.live?.prompt != null))
            latestSide(s.live?.side)
        }
        val at = place.key?.takeIf { place.session == null || place.session == heard.sessionId }
        if (at != null) stage.restore(at, place.offset) else following.value = true
        stage.open(build(heard), heard)
        place.read = { stage.spot()?.let { (key, offset) -> Triple(key, offset, heard.sessionId) } }
        true
    }
    val state = stage.state ?: heard
    var clockKnown by remember(feed) { mutableStateOf(false) }
    /** Takes what the feed now holds, with everything it decides about the page: what stays open, and whether it is caught up with rather than watched. */
    fun take(caughtUp: Boolean = feed.behind(workerNowMillis())) {
        val before = heard
        val next = feed.state
        if (next === before) return
        if (before.sessionId != null && next.sessionId != before.sessionId) { open.clear(); stage.forget() }
        for (turn in ThreadList.settled(before.rows, next.rows)) if (turn.id !in open) {
            val chosen = open.filterValues { it }.keys
            fun within(keys: Set<String>) = ThreadList.touched(before.rows, turn, before.adopted, keys) || ThreadList.touched(next.rows, turn, next.adopted, keys)
            if (within(chosen) || (!stage.following && within(stage.visibleKeys()))) open[turn.id] = true
        }
        if (caughtUp || next.entries.firstOrNull()?.seq != before.entries.firstOrNull()?.seq) stage.cue(ThreadCue.Load)
        next.live?.takeIf { it !== before.live }?.let {
            // The message that travelled fastest tells the two clocks apart best.
            val skew = workerNowMillis() - it.at
            if (!clockKnown || skew < page.skew) { page.skew = skew; clockKnown = true }
        }
        heard = next
    }
    LaunchedEffect(feed) {
        connection.threads.collect { msg ->
            val now = workerNowMillis()
            feed.startup(bootingNow, now)
            val behind = feed.behind(now)
            // While one page gives way to another both listen to this feed, and only the first is told the message was new.
            feed.receive(msg, now)
            take(behind)
            if (feed.needsFullRefresh) polls++
        }
    }
    DisposableEffect(feed, connected, visible, MissionControl.floorScope(data.floorId, w.id)) {
        feed.reopened(workerNowMillis())
        if (connected && visible) { connection.returns.watch(w.id, true); connection.send(ClientMsg.threadWatch(w.id, true, have = feed.latestHave(w.sessionId))) }
        onDispose { if (connected && visible) { connection.returns.watch(w.id, false); connection.send(ClientMsg.threadWatch(w.id, false)) } }
    }
    LaunchedEffect(feed, w.sessionId, connected, visible, polls) {
        if (!connected) { feed.disconnected(); take(); return@LaunchedEffect }
        if (!visible) return@LaunchedEffect
        while (isActive) {
            val now = workerNowMillis()
            feed.startup(bootingNow, now)
            // There is nothing to read before Droid has named its session. What it was asked and how far it is come by themselves.
            if ((w.sessionId != null || !bootingNow) && (feed.needsFullRefresh || feed.quiet(now))) feed.latest(now, w.sessionId)?.let { req -> if (!connection.send(ClientMsg.threadRead(w.id, req, have = feed.latestHave(w.sessionId)))) feed.unsent(req) }
            feed.tick(now)
            take()
            delay(if (feed.state.phase == ThreadPhase.Loading) LOADING_POLL_MS else RECONCILE_POLL_MS)
        }
    }
    LaunchedEffect(heard.loadingEarlier) { while (heard.loadingEarlier) { delay(1_000L); if (feed.tick(workerNowMillis())) take() } }
    LaunchedEffect(stage) { stage.run() }
    LaunchedEffect(stage) { snapshotFlow { val s = heard; build(s) to s }.collect { (items, s) -> stage.submit(items, s) } }
    LaunchedEffect(heard.entries) { latestEntries(heard.entries) }
    val asking = w.state == WorkerStatus.NeedsInput
    val rows = if (state.support == ThreadSupport.Supported) state.rows else emptyList()
    val loaded = remember(state.entries) { state.entries.associateBy { it.id } }
    var clock by remember(feed) { mutableLongStateOf(0L) }
    var holding by remember(queued) { mutableStateOf(false) }
    LaunchedEffect(queued, queueRevision, queueReady, heard.sessionId, heard.entries, droidQueue, clock) {
        val before = queued.snapshot()
        if (queueReady) queued.sync(heard.sessionId, heard.entries)
        onQueuePanel(queued.panel(droidQueue, workerNowMillis()))
        holding = queued.pending.isNotEmpty()
        if (queueReady && before != queued.snapshot()) onQueueChanged()
    }
    LaunchedEffect(holding) { while (holding) { delay(1_000); clock = workerNowMillis() } }
    var searchQuery by rememberSaveable(kept) { mutableStateOf("") }
    var searchActive by rememberSaveable(kept) { mutableIntStateOf(0) }
    val matches = remember(rows, loaded, searchQuery) { ThreadSearch.find(rows, { row -> loaded[row.id]?.text ?: (row as? ThreadRow.Notice)?.text }, searchQuery) }
    LaunchedEffect(matches.size) { if (matches.isEmpty()) searchActive = 0 else searchActive = searchActive.coerceIn(0, matches.lastIndex) }
    val match = matches.getOrNull(searchActive)?.rowId?.takeIf { search }
    page.match = match
    LaunchedEffect(match) { if (match != null) stage.show(match) }
    var rewindTarget by remember(feed) { mutableStateOf<String?>(null) }
    var rewindSent by remember(feed) { mutableStateOf(false) }
    LaunchedEffect(rewinding, rewindError) { if (rewindSent && !rewinding) { if (rewindError == null) rewindTarget = null; rewindSent = false } }
    val latestOpenWorker by rememberUpdatedState(onOpenWorker)
    val latestQuote by rememberUpdatedState(onQuote)
    val openWorker = remember { { id: String -> latestOpenWorker?.invoke(id); Unit } }
    val quote = remember { { text: String -> latestQuote(text) } }
    val rewind = remember(feed) { { id: String -> rewindTarget = id } }
    page.workerName = w.name
    page.ticking = visible && connected
    page.floorDir = remember(data.floors, effectiveFloor) { data.floors.firstOrNull { it.id == effectiveFloor }?.dir }
    page.openWorker = openWorker.takeIf { onOpenWorker != null }
    page.quote = quote
    page.rewind = rewind.takeIf { onRewind != null }
    fun earlier() {
        if (!connected) return
        val (req, before) = feed.earlier(workerNowMillis()) ?: return
        if (!connection.send(ClientMsg.threadRead(w.id, req, before))) feed.unsent(req)
        take()
    }
    LaunchedEffect(stage, heard.hasMore, heard.loadingEarlier, connected) {
        if (!heard.hasMore || heard.loadingEarlier || !connected) return@LaunchedEffect
        snapshotFlow { stage.rows.isNotEmpty() && stage.list.layoutInfo.visibleItemsInfo.any { it.key == ThreadStage.HEAD } }.collect { atTop -> if (atTop) earlier() }
    }
    fun newer() {
        if (!connected) return
        feed.backToLatest()
        stage.forget()
        take()
        polls++
    }
    val asked = remember(feed) { intArrayOf(followRequest) }
    // Before the page is laid out in the room the empty message box leaves.
    SideEffect { if (followRequest != asked[0]) { asked[0] = followRequest; stage.sent() } }
    var resumed by remember(feed) { mutableIntStateOf(followRequest) }
    LaunchedEffect(followRequest) { if (followRequest == resumed) return@LaunchedEffect; resumed = followRequest; stage.jump() }
    fun retry() {
        if (!connected) return
        feed.retry()
        take()
        polls++
    }
    val live = state.live?.takeIf { connected && !state.newerTrimmed }
    val blocked = asking || live?.waiting != null
    val starting = booting && stage.latest.isNotEmpty() && state.rows.isEmpty()
    val line = remember(live, starting) { ThreadList.line(live) ?: if (starting) ThreadLiveLine(ThreadLive.PhaseKind.Working, "Working") else null }
    val context = live?.contextLabel()?.takeUnless { store.settings.showContext && w.contextPercent != null && live.context == null }
    val teammates = remember(w.id, allWorkers) { ThreadTeam.active(w.id, allWorkers) }
    val team = if (ThreadTeam.visible(visible && connected && data.synced && !state.newerTrimmed, ask != null || blocked, live?.phase)) teammates else emptyList()
    val prompted = state.live?.prompt != null
    val plan = remember(state.entries, w.todos, prompted) { val fromEntries = ThreadView.latestPlan(state.entries, prompted); if (fromEntries != null) fromEntries.takeUnless { it.stale } else ThreadView.fallbackPlan(w.todos) }
    val pictures = remember(effectiveFloor, w.id) { effectiveFloor?.let { PictureSource(it, w.id) } }
    CompositionLocalProvider(LocalThreadMotion provides motion) { ProvidePictures(pictures) { Column(modifier.background(if (Palette.artwork == null) ThreadPalette.Bg else Color.Transparent).tagged(Tags.Worker.THREAD)) {
        if (search) { ThreadSearchBar(query = searchQuery, active = searchActive, count = matches.size, onQuery = { searchQuery = it; searchActive = 0 }, onStep = { searchActive = ThreadSearch.step(searchActive, matches.size, it) }, onClose = { onSearch(false) }) }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().clipToBounds()) {
            val side = maxOf(18.dp, (maxWidth - READING_WIDTH) / 2)
            // Everything around the rows is always there, empty when it has nothing to say: see ThreadStage.FURNITURE.
            LazyColumn(state = stage.list, modifier = Modifier.fillMaxSize().then(stage.port).nestedScroll(stage.scrolling).tagged(Tags.Worker.THREAD_LIST), contentPadding = PaddingValues(start = side, end = side, top = 4.dp)) {
                item(key = ThreadStage.HEAD) { Head(w, state, stage.rows.isEmpty(), connected, rawTty, feed.booting, onEarlier = ::earlier, onRetry = ::retry, onTty = onTty) }
                items(stage.rows, key = { it.key }, contentType = { it::class }) { ThreadItemRow(it, page) }
                item(key = NEWER) {
                    if (state.newerTrimmed) Column(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) { Text("Newer messages were let go to make room for older ones.", style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center); QuietButton("Back to the latest", OfficeIcons.ArrowDown, Tags.Worker.THREAD_NEWER, connected, ::newer, Modifier.padding(top = 8.dp)) }
                }
                // One place for both, so the card takes over from the line in one motion.
                item(key = LIVE) { ThreadPlace(stage, LIVE) { LiveSlot(line, live, context, page, card = ask != null); Question(w, ask, state.entries, canAnswer, connected, if (rawTty) onTty else null) } }
                item(key = TEAM) { ThreadPlace(stage, TEAM) { if (team.isNotEmpty()) Team(team) } }
                item(key = END) { Spacer(stage.under.height(16.dp)) }
            }
            if (!themedPhoneWorker) Box(Modifier.align(Alignment.TopCenter).fillMaxWidth().height(8.dp).background(Brush.verticalGradient(listOf(ThreadPalette.Bg, Color.Transparent))))
            Jump(stage, state.newerTrimmed, Modifier.align(Alignment.BottomCenter).padding(bottom = 6.dp))
        }
        val planOpen = open[PLAN_BAR] == true
        StickyPlanBar(plan = plan?.takeIf { state.support == ThreadSupport.Supported }, isOpen = planOpen, onToggle = { open[PLAN_BAR] = !planOpen }, modifier = Modifier.widthIn(max = READING_WIDTH + 20.dp).fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 4.dp, bottom = 6.dp))
        rewindTarget?.let { target -> ThreadRewindDialog(text = loaded[target]?.text.orEmpty(), busy = rewinding, error = rewindError, files = remember(rows, target) { ThreadTurns.rewindFiles(rows, target) }, onChoose = { restore, files -> rewindSent = true; onRewind?.invoke(target, restore, files) }, onCancel = { rewindTarget = null; onRewindCancel() }) }
    } } }
}
@Composable private fun ThreadItemRow(item: ThreadItem, page: ThreadPage) {
    val color = ThreadPalette.Accent
    val ids = remember(item) { when (item) { is ThreadItem.Message -> item.id; is ThreadItem.Notice -> item.row.id; else -> null } }
    val mark = if (ids == null) Modifier else Modifier.drawWithContent { drawContent(); if (page.match == ids) drawRoundRect(color, cornerRadius = CornerRadius(4.dp.toPx()), style = Stroke(1.dp.toPx())) }
    ThreadPlace(page.stage, item.key) {
        Box(Modifier.fillMaxWidth().padding(top = item.gap.dp).then(mark)) {
            when (item) {
                is ThreadItem.Message -> MessageRow(item, page)
                is ThreadItem.Notice -> NoticeRow(item, page)
                is ThreadItem.Turn -> TurnRow(item, page)
                is ThreadItem.Thought -> ThoughtRow(item, page)
                is ThreadItem.Tool -> ToolStep(item, page)
                is ThreadItem.Group -> GroupRow(item, page)
            }
        }
    }
}
/** The live line, quiet about a reply from the moment its words can be read and after it is written. While a [card] asks, it makes way. */
@Composable private fun LiveSlot(line: ThreadLiveLine?, live: ThreadLive?, context: String?, page: ThreadPage, card: Boolean) {
    val stage = page.stage
    val told = untilCard(line, card)
    val texts by remember(live?.pending, stage) { derivedStateOf { live?.pending.orEmpty().filter { it.kind == ThreadLive.PendingKind.Text }.map { text -> stage.text(text.id)?.begun ?: stage.rows.any { it.key == text.id } } } }
    val stands by remember(stage) { derivedStateOf { (stage.rows.lastOrNull() as? ThreadItem.Message)?.let { it.role == ThreadRole.Assistant && stage.text(it.key)?.begun != false } == true } }
    val silence = liveSilence(told, texts, stands)
    val start = live?.phase?.startedAt
    var elapsed by remember(start) { mutableStateOf<String?>(null) }
    LaunchedEffect(start, page.ticking) {
        if (start != null) while (page.ticking) {
            val ms = (workerNowMillis() - page.skew - start).coerceAtLeast(0)
            elapsed = "· ${ThreadTurnLine.duration(ms)}"
            delay(1_000 - ms % 1_000)
        }
    }
    Disclosed(!card, stays = true) { LiveLine(if (start != null && told?.kind == ThreadLive.PhaseKind.Tool) told.copy(said = elapsed) else told, silence, context) }
}
/** A question is on record a moment before its card can be drawn. The line has nothing to say until then, nor from when the card is gone until the turn goes on. */
@Composable private fun untilCard(line: ThreadLiveLine?, card: Boolean): ThreadLiveLine? {
    val blocked = line?.kind == ThreadLive.PhaseKind.Blocked
    val waiting = blocked && !card
    var waited by remember { mutableStateOf(false) }
    LaunchedEffect(waiting) { waited = false; if (waiting) { delay(CARD_MS); waited = true } }
    val asked = remember { booleanArrayOf(false) }
    asked[0] = blocked && (asked[0] || card)
    return if (card) null else if (asked[0] || (waiting && !waited)) ThreadLiveLine(ThreadLive.PhaseKind.Working, "Working") else line
}
private class Asking(val worker: WorkerInfo, val menu: Menu?, val entries: List<ThreadEntry>)
/** The question the worker waits on. It leaves with the words it had. */
@Composable private fun Question(w: WorkerInfo, ask: ThreadAsk?, entries: List<ThreadEntry>, canAnswer: Boolean, connected: Boolean, onTty: (() -> Unit)?) {
    val last = remember { arrayOf<Asking?>(null) }
    if (ask != null) last[0] = Asking(w, ask.menu, entries)
    val alpha = animateFloatAsState(if (ask != null) 1f else 0f, if (LocalThreadMotion.current) tween(ThreadChange.ENTER_MS.toInt()) else snap(), label = "question")
    Disclosed(ask != null) {
        val shown = last[0] ?: return@Disclosed
        val question = remember(shown.worker, shown.menu, shown.entries) { Asks.question(PendingAsk(shown.worker, shown.menu), shown.entries) }
        Box(Modifier.graphicsLayer { this.alpha = alpha.value }.padding(top = 12.dp)) {
            if (shown.menu == null) NeedsTty(shown.worker.name, question, onTty)
            else AskCard(worker = shown.worker, menu = shown.menu, question = question, where = null, context = null, enabled = canAnswer && ask != null, inline = true, connected = connected, entries = shown.entries, onOpenThread = onTty)
        }
    }
}
@Composable private fun Team(team: List<ActiveTeammate>) {
    Column(Modifier.fillMaxWidth()) {
        Text("Team activity", style = MaterialTheme.typography.bodySmall, color = ThreadPalette.TextTertiary, modifier = Modifier.padding(top = 8.dp, bottom = 4.dp))
        for (member in team) key(member.id) {
            Row(Modifier.fillMaxWidth().tagged(Tags.Worker.threadTeammate(member.id)).padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(member.name, style = MaterialTheme.typography.bodySmall, color = ThreadPalette.Text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 120.dp))
                Text(member.activity, style = MaterialTheme.typography.bodySmall, color = ThreadPalette.TextSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            }
        }
    }
}
private val OpenSaver = Saver<SnapshotStateMap<String, Boolean>, ArrayList<String>>(save = { m -> ArrayList(m.map { (key, on) -> (if (on) "1" else "0") + key }) }, restore = { saved -> mutableStateMapOf<String, Boolean>().apply { saved.filter { it.isNotEmpty() }.forEach { put(it.drop(1), it[0] == '1') } } })
/** Where a reader who left the end was reading, by row, for when the page is built again. */
private class Place(val key: String? = null, val offset: Int = 0, val session: String? = null) { var read: () -> Triple<String, Int, String?>? = { null } }
private val PlaceSaver = Saver<Place, ArrayList<String?>>(
    save = { place -> place.read()?.let { (key, offset, session) -> arrayListOf(key, offset.toString(), session) } ?: arrayListOf() },
    restore = { saved -> Place(saved.getOrNull(0), saved.getOrNull(1)?.toIntOrNull() ?: 0, saved.getOrNull(2)) },
)
@Composable private fun Jump(stage: ThreadStage, trimmed: Boolean, modifier: Modifier) {
    val density = LocalDensity.current.density
    val offered by remember(stage, density) { derivedStateOf { stage.rows.isNotEmpty() && ThreadScroll.showJump(stage.following, stage.fromEnd()?.div(density) ?: Float.MAX_VALUE) } }
    if (!offered || trimmed) return
    val shape = RoundedCornerShape(4.dp)
    Box(modifier.size(ThreadLine).clickable(onClickLabel = "Scroll to bottom", role = Role.Button) { stage.jump() }.semantics { contentDescription = "Scroll to bottom" }.tagged(Tags.Worker.THREAD_JUMP), contentAlignment = Alignment.Center) {
        Box(Modifier.size(30.dp).background(ThreadPalette.Surface, shape).border(1.dp, ThreadPalette.BorderStrong, shape), contentAlignment = Alignment.Center) { Icon(OfficeIcons.Chevron, null, Modifier.size(14.dp).rotate(90f).tagged(Tags.Worker.THREAD_JUMP_LABEL), tint = ThreadPalette.Text) }
    }
}
@Composable private fun QuietButton(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, tag: String, enabled: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(4.dp)
    Row(modifier.clip(shape).border(1.dp, ThreadPalette.BorderStrong, shape).clickable(enabled = enabled, role = Role.Button, onClick = onClick).tagged(tag).heightIn(min = ThreadLine).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, Modifier.size(13.dp), tint = if (enabled) ThreadPalette.TextSecondary else ThreadPalette.TextTertiary)
        Spacer(Modifier.width(8.dp))
        Text(text.uppercase(), style = LocalOfficeType.current.eyebrow.copy(color = if (enabled) ThreadPalette.Text else ThreadPalette.TextTertiary))
    }
}
@Composable private fun Head(w: WorkerInfo, state: ThreadState, empty: Boolean, connected: Boolean, rawTty: Boolean, booting: Boolean, onEarlier: () -> Unit, onRetry: () -> Unit, onTty: () -> Unit) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        if (empty || state.support != ThreadSupport.Supported) { Empty(w, state, connected, rawTty, booting, onRetry, onTty); return@Column }
        if (state.loadingEarlier || state.hasMore) Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f).height(1.dp).background(ThreadPalette.Border))
                Box(Modifier.clip(RoundedCornerShape(4.dp)).clickable(enabled = connected && !state.loadingEarlier, role = Role.Button, onClick = onEarlier).tagged(Tags.Worker.THREAD_EARLIER).heightIn(min = ThreadLine).padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                    Text(if (state.loadingEarlier) "Loading previous messages…" else "Load previous messages", style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp, color = if (connected && !state.loadingEarlier) ThreadPalette.TextSecondary else ThreadPalette.TextTertiary))
                }
                Box(Modifier.weight(1f).height(1.dp).background(ThreadPalette.Border))
            }
            state.earlierError?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = ThreadPalette.Danger, modifier = Modifier.padding(top = 6.dp)) }
        } else Eyebrow("Start of the session", Modifier.padding(vertical = 10.dp).tagged(Tags.Worker.THREAD_START), color = ThreadPalette.TextSecondary)
        state.error?.let {
            Row(Modifier.fillMaxWidth().padding(top = 8.dp).panel(RoundedCornerShape(4.dp), ThreadPalette.Danger.copy(alpha = 0.07f), ThreadPalette.Danger.copy(alpha = 0.32f)).tagged(Tags.Worker.THREAD_ERROR).padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("The office couldn't update the thread: $it", style = MaterialTheme.typography.bodySmall, color = ThreadPalette.Danger, modifier = Modifier.weight(1f).padding(vertical = 6.dp))
                Box(Modifier.clip(RoundedCornerShape(3.dp)).clickable(enabled = connected, role = Role.Button, onClick = onRetry).tagged(Tags.Worker.THREAD_RETRY).heightIn(min = ThreadLine).padding(horizontal = 12.dp), contentAlignment = Alignment.Center) { Text("RETRY", style = LocalOfficeType.current.eyebrow.copy(color = if (connected) ThreadPalette.Text else ThreadPalette.TextTertiary)) }
            }
        }
    }
}@Composable private fun Empty(w: WorkerInfo, state: ThreadState, connected: Boolean, rawTty: Boolean, booting: Boolean, onRetry: () -> Unit, onTty: () -> Unit) {
    data class Look(val title: String, val body: String, val color: Color, val retry: Boolean, val tty: Boolean)
    val look = when {
        !connected -> Look("Not connected", "Not connected. The thread loads once the phone reaches the office.", ThreadPalette.TextSecondary, retry = false, tty = true)
        state.phase == ThreadPhase.Ready && state.support != ThreadSupport.Supported -> Look(state.support.title.orEmpty(), state.support.message.orEmpty(), ThreadPalette.Warning, retry = false, tty = true)
        state.phase == ThreadPhase.Loading && booting -> Look("Starting the Droid", "Starting the Droid…", ThreadPalette.TextSecondary, retry = false, tty = false)
        state.phase == ThreadPhase.Loading -> Look("Loading the conversation", "Loading the thread…", ThreadPalette.TextSecondary, retry = false, tty = false)
        w.id == ORCHESTRATOR_ID && w.sessionId == null && state.entries.isEmpty() -> Look("Starting its conversation", "The Orchestrator's conversation shows here once its session starts.", ThreadPalette.TextSecondary, retry = false, tty = true)
        state.phase == ThreadPhase.Error -> Look("Couldn't read the thread", "The office couldn't read the thread: ${state.error?.trimEnd('.') ?: "no reason given"}.", ThreadPalette.Danger, retry = true, tty = true)
        state.phase == ThreadPhase.Unavailable && !rawTty -> Look("No thread to show", "This office can't read this worker's Factory session yet. Update Droid Office on your computer, or try again.", ThreadPalette.Warning, retry = true, tty = false)
        state.phase == ThreadPhase.Unavailable -> Look("No thread to show", "This office doesn't send threads, or can't read this worker's session. Raw TTY shows everything.", ThreadPalette.Warning, retry = true, tty = true)
        else -> Look("Start a conversation", "Your messages and the worker’s replies will appear here.", ThreadPalette.TextTertiary, retry = false, tty = false)
    }
    val loading = connected && state.phase == ThreadPhase.Loading
    val unreadable = connected && state.phase == ThreadPhase.Ready && state.support != ThreadSupport.Supported
    Column(Modifier.fillMaxWidth().then(if (unreadable) Modifier.tagged(Tags.Worker.THREAD_UPDATE) else Modifier).padding(top = 56.dp, bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) { if (loading) Spinner(Modifier.size(16.dp), ThreadPalette.TextSecondary) else Box(Modifier.size(7.dp).background(look.color, RoundedCornerShape(1.dp))) }
        Text(look.title, style = MaterialTheme.typography.titleSmall, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 12.dp).semantics { heading() })
        Text(look.body, style = MaterialTheme.typography.bodySmall, color = ThreadPalette.TextSecondary, textAlign = TextAlign.Center, modifier = Modifier.widthIn(max = 300.dp).padding(top = 4.dp).semantics { liveRegion = LiveRegionMode.Polite }.tagged(Tags.Worker.THREAD_STATE))
        val tty = look.tty && rawTty
        if (look.retry || tty) {
            Row(Modifier.padding(top = 18.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) { if (look.retry) QuietButton("Try again", OfficeIcons.Retry, Tags.Worker.THREAD_RETRY, connected, onRetry); if (tty) QuietButton("Raw TTY", OfficeIcons.Terminal, Tags.Worker.THREAD_RAW_TTY, true, onTty) }
        }
    }
}
/** What Droid itself holds back, as its terminal shows it: the same object for as long as it says the same, though the terminal is drawn anew many times a second. */
@Composable internal fun rememberDroidQueue(screen: State<ScreenState?>): DroidQueue.PendingSnapshot? =
    remember(screen) { derivedStateOf(structuralEqualityPolicy()) { screen.value?.let(DroidQueue::readPending) } }.value
/** The question a worker waits on, once the phone can show it: [menu] is null when it can't be answered from here. */
internal class ThreadAsk(val menu: Menu?)
/** The status arrives before the terminal shows its choices, so an unreadable question is only called that after a while. */
@Composable internal fun rememberThreadAsk(w: WorkerInfo, screen: State<ScreenState?>): ThreadAsk? {
    val asking = w.state == WorkerStatus.NeedsInput
    val menu by remember(w.isShell, w.isCloud, w.cloud?.menu, screen) { derivedStateOf(structuralEqualityPolicy()) { Asks.menu(w, screen.value) } }
    var unreadable by remember(w.id) { mutableStateOf(false) }
    LaunchedEffect(asking, menu == null) { unreadable = false; if (asking && menu == null) { delay(UNREADABLE_MS); unreadable = true } }
    val held = remember(w.id) { arrayOf<Menu?>(null) }
    if (menu != null || !asking || unreadable) held[0] = menu
    val shown = held[0]?.takeIf { asking || it.pointer != null }
    return remember(shown, asking && unreadable) { if (shown != null) ThreadAsk(shown) else if (asking && unreadable) ThreadAsk(null) else null }
}
@Composable private fun NeedsTty(name: String, question: String, onTty: (() -> Unit)?) {
    Column(Modifier.fillMaxWidth().panel(RoundedCornerShape(4.dp), ThreadPalette.Danger.copy(alpha = 0.07f), ThreadPalette.Danger.copy(alpha = 0.4f)).tagged(Tags.Asks.CARD).padding(12.dp)) {
        Eyebrow("${name.ifBlank { "Droid" }} needs your answer", color = ThreadPalette.Danger)
        Text(question, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 6.dp).tagged(Tags.Asks.QUESTION))
        Text(if (onTty == null) "The office can't answer this one from the phone. Answer it in its Factory session." else "The phone can't read this question off the terminal. Answer it in Raw TTY.", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 6.dp).tagged(Tags.Asks.WAITING))
        if (onTty != null) Row(Modifier.fillMaxWidth().padding(top = 10.dp), horizontalArrangement = Arrangement.End) { QuietButton("Answer in Raw TTY", OfficeIcons.Terminal, Tags.Worker.THREAD_RAW_TTY, true, onTty) }
    }
}
@Composable internal fun ThreadWaiting(w: WorkerInfo, onTty: (() -> Unit)?) {
    Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, bottom = 10.dp).panel(RoundedCornerShape(4.dp), ThreadPalette.Surface, ThreadPalette.BorderStrong).tagged(Tags.Worker.THREAD_WAITING).padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("${w.name.ifBlank { "It" }} is waiting on a question. Answer it above${if (onTty != null) ", or in Raw TTY," else ""} before sending a message.", style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f).padding(vertical = 6.dp))
        if (onTty != null) { Spacer(Modifier.width(8.dp)); QuietButton("Raw TTY", OfficeIcons.Terminal, Tags.Worker.THREAD_WAITING_TTY, true, onTty) }
    }
}
