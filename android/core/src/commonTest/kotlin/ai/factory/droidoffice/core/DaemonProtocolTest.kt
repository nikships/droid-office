package ai.factory.droidoffice.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DaemonProtocolTest {
    @Test
    fun decodesWorkerRuntimeAndHelpers() {
        val d = (Protocol.decode("""{"t":"worker.update","worker":{"id":"w1","runtime":"daemon"}}""") as ServerMsg.WorkerUpdate).worker
        assertTrue(d.isDaemon)
        assertFalse(d.isPty)
        assertFalse(d.isHandingOff)

        val p = (Protocol.decode("""{"t":"worker.update","worker":{"id":"w2","runtime":"pty"}}""") as ServerMsg.WorkerUpdate).worker
        assertFalse(p.isDaemon)
        assertTrue(p.isPty)
        assertFalse(p.isHandingOff)

        val h1 = (Protocol.decode("""{"t":"worker.update","worker":{"id":"w3","runtime":"handing_off_to_pty"}}""") as ServerMsg.WorkerUpdate).worker
        assertTrue(h1.isHandingOff)
        val h2 = (Protocol.decode("""{"t":"worker.update","worker":{"id":"w4","runtime":"handing_off_to_daemon"}}""") as ServerMsg.WorkerUpdate).worker
        assertTrue(h2.isHandingOff)

        val legacy = (Protocol.decode("""{"t":"worker.update","worker":{"id":"w5"}}""") as ServerMsg.WorkerUpdate).worker
        assertNull(legacy.runtime)
        assertFalse(legacy.isPty)
        assertFalse(legacy.isDaemon)
    }

    @Test
    fun encodesAllDaemonClientMessages() {
        val attachNoStream = Json.parseToJsonElement(ClientMsg.attach("w1", stream = false)).jsonObject
        assertEquals("worker.attach", attachNoStream.getValue("t").jsonPrimitive.content)
        assertEquals("w1", attachNoStream.getValue("workerId").jsonPrimitive.content)
        assertFalse(attachNoStream.getValue("stream").jsonPrimitive.boolean)

        val attachDefault = Json.parseToJsonElement(ClientMsg.attach("w1")).jsonObject
        assertNull(attachDefault["stream"])

        val handoff = Json.parseToJsonElement(ClientMsg.workerHandoff("w1", WorkerRuntime.PTY, interrupt = true, requestId = "h1")).jsonObject
        assertEquals("worker.handoff", handoff.getValue("t").jsonPrimitive.content)
        assertEquals("pty", handoff.getValue("to").jsonPrimitive.content)
        assertTrue(handoff.getValue("interrupt").jsonPrimitive.boolean)
        assertEquals("h1", handoff.getValue("requestId").jsonPrimitive.content)

        val settings = Json.parseToJsonElement(
            ClientMsg.workerDaemonSettings("w1", modelId = "claude-opus-4-6", reasoningEffort = "high", interactionMode = "spec"),
        ).jsonObject
        assertEquals("worker.daemon.settings", settings.getValue("t").jsonPrimitive.content)
        assertEquals("claude-opus-4-6", settings.getValue("modelId").jsonPrimitive.content)
        assertEquals("high", settings.getValue("reasoningEffort").jsonPrimitive.content)
        assertEquals("spec", settings.getValue("interactionMode").jsonPrimitive.content)

        val askReply = Json.parseToJsonElement(
            ClientMsg.workerDaemonPromptReply(
                "w1",
                "req-1",
                "ask_user",
                DaemonPromptReplyPayload.AskUser(listOf(DaemonPromptAnswer(0, "Which DB?", "Postgres"))),
                "r-1",
            ),
        ).jsonObject
        assertEquals("worker.daemon.prompt_reply", askReply.getValue("t").jsonPrimitive.content)
        assertEquals("req-1", askReply.getValue("promptRequestId").jsonPrimitive.content)
        assertEquals("ask_user", askReply.getValue("kind").jsonPrimitive.content)
        val answers = askReply.getValue("payload").jsonObject.getValue("answers").jsonArray
        assertEquals("Postgres", answers[0].jsonObject.getValue("answer").jsonPrimitive.content)

        val permReply = Json.parseToJsonElement(
            ClientMsg.workerDaemonPromptReply(
                "w1",
                "req-2",
                "permission",
                DaemonPromptReplyPayload.Permission(selectedOption = "proceed_once", comment = "Looks safe"),
            ),
        ).jsonObject
        assertEquals("proceed_once", permReply.getValue("payload").jsonObject.getValue("selectedOption").jsonPrimitive.content)
        assertEquals("Looks safe", permReply.getValue("payload").jsonObject.getValue("comment").jsonPrimitive.content)

        val pickReply = Json.parseToJsonElement(
            ClientMsg.workerDaemonPromptReply(
                "w1",
                "req-3",
                "pick_options",
                DaemonPromptReplyPayload.PickOptions(selectedIds = listOf("opt-a", "opt-b")),
            ),
        ).jsonObject
        assertEquals(listOf("opt-a", "opt-b"), pickReply.getValue("payload").jsonObject.getValue("selectedIds").jsonArray.map { it.jsonPrimitive.content })

        val q = Json.parseToJsonElement(ClientMsg.workerDaemonQueue("w1", queueRequestId = "q-9", action = "steer")).jsonObject
        assertEquals("worker.daemon.queue", q.getValue("t").jsonPrimitive.content)
        assertEquals("steer", q.getValue("action").jsonPrimitive.content)
        assertEquals("q-9", q.getValue("queueRequestId").jsonPrimitive.content)

        val compact = Json.parseToJsonElement(ClientMsg.workerDaemonCompact("w1", "Keep API changes")).jsonObject
        assertEquals("worker.daemon.compact", compact.getValue("t").jsonPrimitive.content)
        assertEquals("Keep API changes", compact.getValue("customInstructions").jsonPrimitive.content)

        val rewind = Json.parseToJsonElement(
            ClientMsg.workerDaemonRewind(
                "w1",
                "msg-7",
                listOf(DaemonRewindFileSnapshot("/repo/a.ts", "snap-1", 120)),
                listOf(DaemonRewindCreatedFile("/repo/new.ts")),
                "Fork 1",
            ),
        ).jsonObject
        assertEquals("worker.daemon.rewind", rewind.getValue("t").jsonPrimitive.content)
        assertEquals("msg-7", rewind.getValue("messageId").jsonPrimitive.content)
        assertEquals("Fork 1", rewind.getValue("forkTitle").jsonPrimitive.content)
        assertEquals(1, rewind.getValue("filesToRestore").jsonArray.size)
        assertEquals(1, rewind.getValue("filesToDelete").jsonArray.size)

        val mcpAdd = Json.parseToJsonElement(
            ClientMsg.workerDaemonMcpManage(
                "w1",
                "add",
                "linear",
                DaemonMcpServerAddConfig(type = "http", url = "https://mcp.linear.app/sse"),
            ),
        ).jsonObject
        assertEquals("worker.daemon.mcp_manage", mcpAdd.getValue("t").jsonPrimitive.content)
        assertEquals("add", mcpAdd.getValue("action").jsonPrimitive.content)
        assertEquals("linear", mcpAdd.getValue("serverName").jsonPrimitive.content)
        assertEquals("https://mcp.linear.app/sse", mcpAdd.getValue("config").jsonObject.getValue("url").jsonPrimitive.content)

        val mcpAuth = Json.parseToJsonElement(ClientMsg.workerDaemonMcpAuth("w1", "linear", "submit_code", "abc123")).jsonObject
        assertEquals("worker.daemon.mcp_auth", mcpAuth.getValue("t").jsonPrimitive.content)
        assertEquals("submit_code", mcpAuth.getValue("action").jsonPrimitive.content)
        assertEquals("abc123", mcpAuth.getValue("code").jsonPrimitive.content)

        val killBg = Json.parseToJsonElement(ClientMsg.workerDaemonKillBg("w1", "bg-1")).jsonObject
        assertEquals("worker.daemon.kill_bg", killBg.getValue("t").jsonPrimitive.content)
        assertEquals("bg-1", killBg.getValue("processId").jsonPrimitive.content)

        val retrySetup = Json.parseToJsonElement(ClientMsg.workerDaemonRetrySetup("w1")).jsonObject
        assertEquals("worker.daemon.retry_setup", retrySetup.getValue("t").jsonPrimitive.content)
    }

    @Test
    fun decodesAllDaemonServerMessagesAndActionResultCodes() {
        val busy = Protocol.decode("""{"t":"action.result","requestId":"r1","ok":false,"code":"busy","workerId":"w1","error":"Mid-turn","note":"Interrupt first"}""") as ServerMsg.ActionResult
        assertFalse(busy.ok)
        assertEquals("busy", busy.code)
        assertEquals("w1", busy.workerId)
        assertEquals("Interrupt first", busy.note)

        val ctx = Protocol.decode(
            """{"t":"worker.daemon.context","workerId":"w1","breakdown":{"modelId":"claude-opus-4-6","contextBudget":200000,"usedTokens":84000,"freeTokens":116000,"categories":[{"name":"Messages","tokens":50000},{"name":"Tools","tokens":34000}],"mcpServers":[{"name":"linear","tokens":4200,"toolCount":12}],"skills":[{"name":"refactor","location":"user","tokens":800}],"droids":[{"name":"explorer","location":"project","tokens":500}]}}""",
        ) as ServerMsg.DaemonContext
        assertEquals("w1", ctx.workerId)
        assertEquals(200000L, ctx.breakdown?.contextBudget)
        assertEquals(2, ctx.breakdown?.categories?.size)
        assertEquals("linear", ctx.breakdown?.mcpServers?.single()?.name)

        val compacted = Protocol.decode("""{"t":"worker.daemon.compacted","workerId":"w1","ok":true}""") as ServerMsg.DaemonCompacted
        assertTrue(compacted.ok)

        val rInfo = Protocol.decode(
            """{"t":"worker.daemon.rewind_info","workerId":"w1","messageId":"m1","info":{"availableFiles":[{"filePath":"/a.ts","contentHash":"s1","size":400}],"createdFiles":[{"filePath":"/b.ts"}],"evictedFiles":[{"filePath":"/big.bin","reason":"too large"}]}}""",
        ) as ServerMsg.DaemonRewindInfoResult
        assertEquals("m1", rInfo.messageId)
        assertEquals(1, rInfo.info?.availableFiles?.size)
        assertEquals(1, rInfo.info?.createdFiles?.size)
        assertEquals("too large", rInfo.info?.evictedFiles?.single()?.reason)

        val rewound = Protocol.decode("""{"t":"worker.daemon.rewound","workerId":"w1","messageId":"m1","ok":true,"newSessionId":"s-fork","restoredCount":1,"deletedCount":2}""") as ServerMsg.DaemonRewound
        assertTrue(rewound.ok)
        assertEquals("s-fork", rewound.newSessionId)
        assertEquals(1, rewound.restoredCount)
        assertEquals(2, rewound.deletedCount)

        val mcpList = Protocol.decode(
            """{"t":"worker.daemon.mcp_list","workerId":"w1","servers":[{"name":"droid-office-session","serverType":"http","status":"connected","builtIn":true,"toolCount":8},{"name":"linear","serverType":"http","status":"needs_auth","requiresAuth":true}],"summary":{"total":2,"connected":1,"needsAuth":1,"failing":0}}""",
        ) as ServerMsg.DaemonMcpList
        assertEquals(2, mcpList.servers.size)
        assertEquals(1, mcpList.summary.needsAuth)

        val mcpTools = Protocol.decode(
            """{"t":"worker.daemon.mcp_tools","workerId":"w1","serverName":"linear","tools":[{"serverName":"linear","name":"get_issue","description":"Fetch an issue","isEnabled":true}]}""",
        ) as ServerMsg.DaemonMcpTools
        assertEquals("linear", mcpTools.serverName)
        assertEquals("get_issue", mcpTools.tools.single().name)

        val mcpAuth = Protocol.decode(
            """{"t":"worker.daemon.mcp_auth","workerId":"w1","serverName":"linear","authUrl":"https://auth.example.com","state":"awaiting_code"}""",
        ) as ServerMsg.DaemonMcpAuth
        assertEquals("https://auth.example.com", mcpAuth.authUrl)
        assertEquals("awaiting_code", mcpAuth.state)

        val skills = Protocol.decode(
            """{"t":"worker.daemon.skills_list","workerId":"w1","skills":[{"name":"luminous-design","description":"Design language","location":"personal","enabled":true}],"projectAvailable":true}""",
        ) as ServerMsg.DaemonSkillsList
        assertEquals("luminous-design", skills.skills.single().name)
        assertEquals(true, skills.projectAvailable)

        val cmds = Protocol.decode(
            """{"t":"worker.daemon.commands_list","workerId":"w1","commands":[{"name":"review","description":"Code review","argumentHint":"[branch]"}]}""",
        ) as ServerMsg.DaemonCommandsList
        assertEquals("review", cmds.commands.single().name)
        assertEquals("[branch]", cmds.commands.single().argumentHint)
    }

    @Test
    fun decodesDaemonThreadLiveExtensionsAndAllPromptVariants() {
        val rawAsk = """{
            "t":"thread.live","workerId":"w1","sessionId":"s1",
            "live":{
                "rev":9,"at":2000,"status":"waiting","working":"authenticating","runtime":"daemon",
                "stream":{"kind":"text","text":"hi","since":1900,"messageId":"m-99"},
                "context":{"modelId":"claude-opus-4-6","usedTokens":45000,"contextBudget":200000,"freeTokens":155000},
                "queue":{"steering":[{"requestId":"q1","text":"focus on tests","createdAt":1950}],"queued":[{"requestId":"q2","text":"then deploy","createdAt":1960}]},
                "prompt":{"kind":"ask_user","requestId":"p1","questions":[{"index":0,"question":"Framework?","topic":"Stack","options":["Compose","XML"],"multiSelect":false}]},
                "mcpSummary":{"total":3,"connected":2,"needsAuth":1,"failing":0},
                "setup":{"running":true,"lines":["npm ci","done"]},
                "backgroundProcesses":[{"id":"bg1","command":"npm run dev","startedAt":1900,"pid":1234}]
            }
        }"""
        val msg = Protocol.decode(rawAsk) as ServerMsg.ThreadLiveUpdate
        val live = msg.live
        assertEquals("daemon", live.runtime)
        assertEquals("m-99", live.stream?.messageId)
        assertEquals(45000L, live.context?.usedTokens)
        assertEquals(200000L, live.context?.contextBudget)
        assertEquals(1, live.queue?.steering?.size)
        assertEquals("q1", live.queue?.steering?.single()?.requestId)
        assertEquals("q2", live.queue?.queued?.single()?.requestId)
        assertEquals(1, live.mcpSummary?.needsAuth)
        val setup = assertNotNull(live.setup)
        assertTrue(setup.running)
        assertEquals(2, setup.lines.size)
        assertEquals(1234, live.backgroundProcesses.single().pid)
        assertEquals(ThreadLive.Status.Pondering, ThreadLive.liveStatus("authenticating", false))

        val ask = assertIs<ThreadInteractivePrompt.AskUser>(live.prompt)
        assertEquals("p1", ask.requestId)
        assertEquals("Framework?", ask.questions.single().question)

        val specJson = Json.parseToJsonElement("""{"kind":"exit_spec_mode","requestId":"p2","plan":"## Plan\n1. Ship","title":"Rollout"}""")
        val spec = assertIs<ThreadInteractivePrompt.ExitSpecMode>(ThreadInteractivePrompt.of(specJson))
        assertEquals("Rollout", spec.title)
        assertEquals("## Plan\n1. Ship", spec.plan)

        val pickJson = Json.parseToJsonElement("""{"kind":"pick_options","requestId":"p3","title":"Select files","multi":true,"preselectedIds":["f1"],"rows":[{"id":"f1","label":"App.kt","detail":"Main"}]}""")
        val pick = assertIs<ThreadInteractivePrompt.PickOptions>(ThreadInteractivePrompt.of(pickJson))
        assertTrue(pick.multi)
        assertEquals(listOf("f1"), pick.preselectedIds)
        assertEquals("App.kt", pick.rows.single().label)

        val permJson = Json.parseToJsonElement("""{"kind":"tool_permission","requestId":"p4","toolName":"Execute","confirmationType":"bash","summary":"Run rm -rf build","options":["proceed_once","cancel"]}""")
        val perm = assertIs<ThreadInteractivePrompt.ToolPermission>(ThreadInteractivePrompt.of(permJson))
        assertEquals("Execute", perm.toolName)
        assertEquals(listOf("proceed_once", "cancel"), perm.options)
    }

    @Test
    fun decodesOfficeAndGenericMcpToolCardsAndHelpers() {
        assertTrue(isOfficeMcpServerName("droid-office-session"))
        assertTrue(isOfficeMcpServerName("droid-office"))
        assertFalse(isOfficeMcpServerName("linear"))
        assertTrue(ToolCards.isOfficeMcpServer("droid-office-session"))
        assertEquals("Droid Office", ToolCards.mcpServerLabel("droid-office-session"))
        assertEquals("Linear", ToolCards.mcpServerLabel("linear"))
        assertEquals("Create Pull Request", ToolCards.humanizeToolName("create_pull_request"))
        assertEquals("45k", ToolCards.formatTokenCount(45000))
        assertEquals("1.2M", ToolCards.formatTokenCount(1200000))
        assertEquals(22, ToolCards.contextPercent(45000, 200000))
        assertEquals("1.5 KB", ToolCards.formatByteSize(1536))

        val presentationJson = Json.parseToJsonElement(
            """{
                "version":1,
                "rows":[
                    {
                        "kind":"activity","id":"act:1","from":1,"to":1,"state":"complete","live":false,"open":false,"label":"Used office tools",
                        "blocks":[
                            {
                                "kind":"tools","id":"b:1","state":"complete","category":"office","card":"office","live":false,
                                "actions":[
                                    {
                                        "id":"a:1","name":"droid-office-session___team_report","title":"team_report","state":"complete","icon":"office","card":"office",
                                        "mcp":{"server":"droid-office-session","serverLabel":"Droid Office","tool":"team_report","toolLabel":"Team Report","primaryArg":"Done","office":{"group":"team","workerName":"Nibble","branch":"feat/dnt-android","prUrl":"https://github.com/nikships/droid-office/pull/622","urgent":false}}
                                    }
                                ]
                            }
                        ]
                    }
                ]
            }""",
        )
        val model = ThreadPresentation.of(presentationJson)
        assertNotNull(model)
        val act = model.rows.single() as ThreadRow.Activity
        val block = act.blocks.single() as ThreadBlock.Tools
        assertEquals(ThreadCardKind.Office, block.card)
        val action = block.actions.single()
        assertEquals(ThreadCardKind.Office, action.card)
        assertEquals(ToolCards.Glyph.Office, ToolCards.glyph(action))
        assertEquals("droid-office-session", action.mcp?.server)
        assertEquals("Droid Office", action.mcp?.serverLabel)
        assertEquals("team", action.mcp?.office?.group)
        assertEquals("https://github.com/nikships/droid-office/pull/622", action.mcp?.office?.prUrl)
    }
}
