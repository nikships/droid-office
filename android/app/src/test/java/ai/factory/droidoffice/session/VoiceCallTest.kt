package ai.factory.droidoffice.session
import ai.factory.droidoffice.core.*
import ai.factory.droidoffice.data.*
import ai.factory.droidoffice.net.*
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import java.io.File
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.*
import org.junit.*
import org.junit.Assert.*
import org.junit.rules.TemporaryFolder
class VoiceCallTest {
    @get:Rule val folder = TemporaryFolder()
    private class FakeLiveSocket(val listener: LiveSocketListener) : LiveSocket {
        val sent = mutableListOf<String>()
        var closedWith: Int? = null
        override fun send(text: String): Boolean { sent += text; return true }
        override fun close(code: Int, reason: String?) { closedWith = code }
    }
    private class FakeSpeaker : VoiceSpeaker {
        override val speaking = false
        override val level = 0f
        override fun play(pcm: ByteArray) = Unit
        override fun chime() = Unit
        override fun interrupt() = Unit
        override fun close() = Unit
    }
    private class FakePlatform : VoicePlatform {
        val opened = Channel<FakeLiveSocket>(Channel.UNLIMITED)
        override val sockets = LiveSockets { _, listener -> FakeLiveSocket(listener).also { opened.trySend(it) } }
        override fun begin() = Unit
        override fun recording() = Unit
        override fun end() = Unit
        override fun openSpeaker(): VoiceSpeaker = FakeSpeaker()
        override fun openMic(onFrame: (pcm: ByteArray, level: Float) -> Unit): MicOpen = MicOpen.Refused(MicProblem.Denied)
    }
    private class FakeOffice(val id: String, val base: String) {
        val sockets = Channel<OfficeSocketListener>(Channel.UNLIMITED)
        val sent = Channel<JsonObject>(Channel.UNLIMITED)
        val allSent = mutableListOf<JsonObject>()
        val liveSessionRequests = mutableListOf<String>()
        suspend fun nextMessage(skipThreadRead: Boolean = true): JsonObject {
            while (true) {
                val msg = sent.receive()
                if (!skipThreadRead || msg.getValue("t").jsonPrimitive.content != "thread.read") return msg
            }
        }
        fun drainSent(): List<JsonObject> = buildList { while (true) { add(sent.tryReceive().getOrNull() ?: break) } }
    }
    private fun createEnv(scope: CoroutineScope, job: Job, offices: List<FakeOffice>): Triple<OfficeStore, OfficeConnection, FakePlatform> {
        val prefs = AndroidOfficePreferences(PreferenceDataStoreFactory.create(scope = CoroutineScope(job + Dispatchers.IO)) { File(folder.root, "offices.preferences_pb") })
        val vault = object : OfficeVault {
            val keys = mutableMapOf<String, OfficeKey>()
            override fun seal(office: PairedOffice, token: String): String { val h = "h-${office.id}"; keys[h] = OfficeKey(office.id, office.auth, office.bases, token); return h }
            override fun open(office: PairedOffice, sealed: String) = keys[sealed]?.auth(office)
            override fun discard(sealed: String) { keys.remove(sealed) }
        }
        val store = OfficeStore(prefs, scope, vault, Receipts(File(folder.root, "receipts")))
        val byBase = offices.associateBy { it.base }
        val api = OfficeApi(object : OfficeTransport {
            override fun pairingOrigins(bases: List<String>) = iosPairingOrigins(bases, simulator = false)
            override suspend fun execute(request: OfficeRequest): WbFetched {
                val office = byBase.getValue(request.base)
                val path = request.url().removePrefix(request.base)
                val json = when {
                    path == "/api/mobile/hello" -> """{"ok":true,"deviceId":"${office.id}","office":{"name":"${office.id}"}}"""
                    path.startsWith("/api/live/session") -> {
                        office.liveSessionRequests += path
                        """{"token":"tok-${office.id}","setup":{"model":"models/gemini-live-1"}}"""
                    }
                    else -> error("Unexpected request $path on ${office.id}")
                }
                return WbFetched(200, "application/json", emptyMap(), json.encodeToByteArray())
            }
            override fun fetch(request: OfficeRequest): WbFetched = error("Unexpected resource request")
            override fun socket(request: OfficeRequest, listener: OfficeSocketListener): OfficeSocket {
                val office = byBase.getValue(request.base)
                office.sockets.trySend(listener)
                return object : OfficeSocket {
                    override fun send(text: String): Boolean {
                        val obj = OfficeJson.parseToJsonElement(text).jsonObject
                        office.allSent += obj
                        return office.sent.trySend(obj).isSuccess
                    }
                    override fun cancel() = Unit
                }
            }
        })
        val network = object : OfficeNetwork { override val state = MutableStateFlow(NetState(true, "wifi", wifi = true, vpn = false)) }
        val connection = OfficeConnection(scope, api, store, network, "Phone")
        return Triple(store, connection, FakePlatform())
    }
    private fun welcomeJson() = """{"t":"welcome","floor":"home","floors":[{"id":"home"}],"building":[],"missionControl":{"orchestrator":{"settings":{"on":true},"agent":{"worker":{"id":"orchestrator","name":"Orchestrator","status":"idle","createdAt":10,"sessionId":"s1"}}}}}"""
    @Test fun switchingOfficesEndsTheActiveCallWithoutTouchingTheNewOffice() = runBlocking {
        val job = SupervisorJob()
        val scope = CoroutineScope(coroutineContext + job)
        val officeA = FakeOffice("office-a", "https://office-a.example")
        val officeB = FakeOffice("office-b", "https://office-b.example")
        val (store, connection, platform) = createEnv(scope, job, listOf(officeA, officeB))
        val voice = VoiceCall(scope, connection, platform)
        val notices = Channel<VoiceNotice>(Channel.UNLIMITED)
        val noticeJob = scope.launch(start = CoroutineStart.UNDISPATCHED) { voice.notices.collect { notices.trySend(it) } }
        try {
            withTimeout(5_000) {
                store.save(PairedOffice(officeB.id, "Office B", bases = listOf(officeB.base)), "tok-b")
                store.save(PairedOffice(officeA.id, "Office A", bases = listOf(officeA.base)), "tok-a")
                store.snapshot.first { it.activeId == officeA.id }
                connection.hold("test")
                val wsA = officeA.sockets.receive()
                wsA.text(welcomeJson())
                connection.link.first { it.phase == Phase.Connected && it.officeId == officeA.id }
                voice.start()
                val live = platform.opened.receive()
                live.listener.opened()
                live.listener.text("""{"setupComplete":{}}""")
                voice.state.first { it.active && it.link == VoiceLink.Live }
                val voiceOn = officeA.nextMessage()
                assertEquals("orchestrator.voice", voiceOn.getValue("t").jsonPrimitive.content)
                assertTrue(voiceOn.getValue("on").jsonPrimitive.boolean)
                store.setActive(officeB.id)
                val wsB = officeB.sockets.receive()
                wsB.text(welcomeJson())
                connection.link.first { it.phase == Phase.Connected && it.officeId == officeB.id }
                voice.state.first { !it.active }
                assertEquals(1000, live.closedWith)
                assertEquals(VoiceNotice("Call ended because you switched offices.", warn = false), notices.receive())
                assertEquals("Office B never mints a voice session for Office A's call", emptyList<String>(), officeB.liveSessionRequests)
                assertEquals("Office B receives no messages from Office A's call", emptyList<JsonObject>(), officeB.allSent)
            }
        } finally {
            noticeJob.cancel()
            job.cancelAndJoin()
        }
    }
    @Test fun forgettingTheActiveOfficeEndsTheActiveCall() = runBlocking {
        val job = SupervisorJob()
        val scope = CoroutineScope(coroutineContext + job)
        val officeA = FakeOffice("office-a", "https://office-a.example")
        val (store, connection, platform) = createEnv(scope, job, listOf(officeA))
        val voice = VoiceCall(scope, connection, platform)
        val notices = Channel<VoiceNotice>(Channel.UNLIMITED)
        val noticeJob = scope.launch(start = CoroutineStart.UNDISPATCHED) { voice.notices.collect { notices.trySend(it) } }
        try {
            withTimeout(5_000) {
                store.save(PairedOffice(officeA.id, "Office A", bases = listOf(officeA.base)), "tok-a")
                store.snapshot.first { it.activeId == officeA.id }
                connection.hold("test")
                val wsA = officeA.sockets.receive()
                wsA.text(welcomeJson())
                connection.link.first { it.phase == Phase.Connected && it.officeId == officeA.id }
                voice.start()
                val live = platform.opened.receive()
                live.listener.opened()
                live.listener.text("""{"setupComplete":{}}""")
                voice.state.first { it.active && it.link == VoiceLink.Live }
                store.remove(officeA.id)
                voice.state.first { !it.active }
                assertEquals(1000, live.closedWith)
                assertEquals(VoiceNotice("Call ended because this office was removed.", warn = false), notices.receive())
            }
        } finally {
            noticeJob.cancel()
            job.cancelAndJoin()
        }
    }
    @Test fun voiceCallUsesOrchestratorVoiceInsteadOfWorkerAttachAcrossScreenAndHangup() = runBlocking {
        val job = SupervisorJob()
        val scope = CoroutineScope(coroutineContext + job)
        val officeA = FakeOffice("office-a", "https://office-a.example")
        val (store, connection, platform) = createEnv(scope, job, listOf(officeA))
        val voice = VoiceCall(scope, connection, platform)
        try {
            withTimeout(5_000) {
                store.save(PairedOffice(officeA.id, "Office A", bases = listOf(officeA.base)), "tok-a")
                store.snapshot.first { it.activeId == officeA.id }
                connection.hold("test")
                val ws1 = officeA.sockets.receive()
                ws1.text(welcomeJson())
                connection.link.first { it.phase == Phase.Connected && it.officeId == officeA.id }
                voice.start()
                val live = platform.opened.receive()
                live.listener.opened()
                live.listener.text("""{"setupComplete":{}}""")
                voice.state.first { it.active && it.link == VoiceLink.Live }
                val onConnect = officeA.nextMessage()
                assertEquals("orchestrator.voice", onConnect.getValue("t").jsonPrimitive.content)
                assertTrue(onConnect.getValue("on").jsonPrimitive.boolean)
                assertTrue("voice call never sends worker.attach", officeA.allSent.none { it.getValue("t").jsonPrimitive.content == "worker.attach" })
                // Opening and leaving the Orchestrator screen only sends its own pane attach/detach, never a voice watch.
                connection.attach(ORCHESTRATOR_ID)
                val screenAttach = officeA.nextMessage()
                assertEquals("worker.attach", screenAttach.getValue("t").jsonPrimitive.content)
                assertNull("pane attach streams normally", screenAttach["stream"])
                connection.detach(ORCHESTRATOR_ID)
                val screenDetach = officeA.nextMessage()
                assertEquals("worker.detach", screenDetach.getValue("t").jsonPrimitive.content)
                // Dropping and reconnecting the same office keeps the call alive and re-announces orchestrator.voice.
                ws1.closed(1006, "dropped")
                val ws2 = officeA.sockets.receive()
                ws2.text(welcomeJson())
                val onReconnect = officeA.nextMessage()
                assertEquals("orchestrator.voice", onReconnect.getValue("t").jsonPrimitive.content)
                assertTrue(onReconnect.getValue("on").jsonPrimitive.boolean)
                assertTrue("call survives same-office reconnect", voice.state.value.active)
                // Hanging up sends orchestrator.voice(false) and no worker.detach.
                voice.end()
                val onEnd = officeA.nextMessage()
                assertEquals("orchestrator.voice", onEnd.getValue("t").jsonPrimitive.content)
                assertFalse(onEnd.getValue("on").jsonPrimitive.boolean)
                assertEquals(emptyList<JsonObject>(), officeA.drainSent())
            }
        } finally {
            job.cancelAndJoin()
        }
    }
}
