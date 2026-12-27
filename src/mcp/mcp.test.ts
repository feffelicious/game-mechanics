import { spawn } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { createServer, type Server as HttpServer } from "node:http"
import { join, resolve } from "node:path"
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events"
import { toNodeHandler } from "@modelcontextprotocol/node"
import { createMcpHandler } from "@modelcontextprotocol/server"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { hopper, type Hopper } from "../overview/hopper.fixture.ts"
import { startWorkbenchServer, type WorkbenchServer } from "../serve/workbench.ts"
import { WorkbenchStore } from "../workbench/store.ts"
import { createMechanicsMcp } from "./server.ts"

const jsonOf = <T = unknown>(res: { content?: { type: string; text?: string }[] }): T => {
  const text = res.content?.find((c) => c.type === "text")?.text ?? ""
  const idx = text.indexOf("{")
  return JSON.parse(idx >= 0 ? text.slice(idx) : text) as T
}

describe("MCP server (2026-07-28 + 2025-11-25 + SEP-3415 Events)", () => {
  let game: Hopper
  let store: WorkbenchStore
  let http: HttpServer
  let mcpClose: () => Promise<void>
  let url: URL
  let refreshCalls: { fetch?: boolean }[] = []

  beforeAll(async () => {
    game = hopper()
    store = new WorkbenchStore(join(game.root, ".git", "mechanics"))
    const { factory } = createMechanicsMcp({
      root: game.root,
      folder: "docs/mechanics",
      store,
      onRefresh: (opts) => {
        refreshCalls.push(opts ?? {})
      },
      eventsOptions: { checkIntervalMs: 40, defaultNextPollMs: 100, heartbeatMs: 10_000 },
    })
    const mcpHandler = createMcpHandler(factory)
    mcpClose = () => mcpHandler.close()
    const nodeHandler = toNodeHandler(mcpHandler)
    http = createServer((req, res) => void nodeHandler(req, res))
    await new Promise<void>((ok) => http.listen(0, "127.0.0.1", () => ok()))
    const port = (http.address() as { port: number }).port
    url = new URL(`http://127.0.0.1:${port}/mcp`)
  }, 60_000)

  afterAll(async () => {
    await mcpClose()
    await new Promise<void>((ok) => http.close(() => ok()))
    game.end()
  })

  it("exposes tools, resources, prompts, and SEP-3415 event descriptors to 2026-07-28 clients", async () => {
    const events = new EventsClientExtension({ pollIntervalFloorMs: 50 })
    const client = new Client({ name: "test-2026", version: "1.0.0" }, { versionNegotiation: { mode: "auto" }, extensions: [events] })
    await client.connect(new StreamableHTTPClientTransport(url))
    try {
      const tools = await client.listTools()
      expect(tools.tools.map((t) => t.name)).toEqual(
        expect.arrayContaining([
          "get_overview",
          "get_mechanic",
          "get_plan",
          "get_roadmap",
          "check_mechanics",
          "list_tasks",
          "get_task",
          "claim_task",
          "update_task",
          "ask_question",
          "complete_task",
          "refresh_wall",
        ]),
      )

      const { events: eventDescs } = await events.list()
      expect(eventDescs.map((e) => e.name).sort()).toEqual([
        "mechanics.changed",
        "question.answered",
        "task.agreed",
        "task.created",
        "task.feedback",
      ])

      const overview = jsonOf<{ title: string; mechanics: { id: string }[] }>(await client.callTool({ name: "get_overview", arguments: {} }))
      expect(overview.title).toBe("Hopper")
      expect(overview.mechanics.map((m) => m.id)).toContain("climb")

      const climb = jsonOf<{ id: string; plans: { file: string; content?: string }[]; dependencies: { id: string; state: string }[] }>(
        await client.callTool({ name: "get_mechanic", arguments: { id: "climb" } }),
      )
      expect(climb.dependencies).toEqual([{ id: "jump", name: "Jump", state: "live" }])
      expect(climb.plans[0]?.content).toContain("# Climb")

      const plan = jsonOf<{ path: string; content: string; mechanics: { id: string }[] }>(
        await client.callTool({ name: "get_plan", arguments: { plan: "1-climb.md" } }),
      )
      expect(plan.path).toBe("docs/plans/1-climb.md")
      expect(plan.mechanics.map((m) => m.id)).toEqual(["climb"])

      const checked = jsonOf<{ ok: boolean; count: number }>(await client.callTool({ name: "check_mechanics", arguments: {} }))
      expect(checked.ok).toBe(true)
      expect(checked.count).toBe(9)

      const res = await client.readResource({ uri: "mechanics://mechanic/climb" })
      expect((res.contents[0] as { text?: string }).text).toContain("Wall climb")

      const prompt = await client.getPrompt({ name: "work_on_next_task" })
      expect(prompt.messages[0]?.content.type).toBe("text")
    } finally {
      await client.close()
    }
  })

  it("also serves legacy 2025-11-25 clients over the same endpoint", async () => {
    const legacy = new Client({ name: "test-legacy", version: "1.0.0" })
    await legacy.connect(new StreamableHTTPClientTransport(url))
    try {
      const tools = await legacy.listTools()
      expect(tools.tools.map((t) => t.name)).toContain("claim_task")
      const road = jsonOf<{ rows: { id?: string }[] }>(await legacy.callTool({ name: "get_roadmap", arguments: {} }))
      expect(road.rows.some((r) => r.id === "climb")).toBe(true)
    } finally {
      await legacy.close()
    }
  })

  it("delivers filtered push/poll events, fetches PRs on complete_task, and routes agreed PRs via work_on_next_task", async () => {
    const events = new EventsClientExtension({ pollIntervalFloorMs: 50 })
    const client = new Client({ name: "test-agent", version: "1.0.0" }, { versionNegotiation: { mode: "auto" }, extensions: [events] })
    await client.connect(new StreamableHTTPClientTransport(url))
    try {
      const sub = await events.subscribe<{ taskId: string; intent: string; title: string }>({
        name: "task.created",
        arguments: { intent: "plan" },
        delivery: "push",
      })
      expect(sub.deliveryMode).toBe("push")

      const { task: buildTask } = store.createTask({ intent: "build", title: "Build jump", notes: ["jump"], prompt: "Build it." })
      const { task } = store.createTask({ intent: "plan", title: "Plan ice", notes: ["ice"], prompt: "Plan ice." })

      const received = await Promise.race([
        (async () => {
          for await (const ev of sub) {
            await sub.cancel()
            return ev
          }
          return undefined
        })(),
        new Promise<undefined>((_, reject) => setTimeout(() => reject(new Error("timed out waiting for push event")), 5000)),
      ])
      expect(received?.data.taskId).toBe(task.id)
      expect(received?.data.intent).toBe("plan")

      // First agent claims; second agent is rejected without force, allowed with force.
      await client.callTool({ name: "claim_task", arguments: { taskId: task.id, agent: "hopper-bot", branch: "plan/ice" } })
      const doubleClaim = await client.callTool({ name: "claim_task", arguments: { taskId: task.id, agent: "other-bot" } })
      expect(doubleClaim.isError).toBe(true)
      const takeover = await client.callTool({ name: "claim_task", arguments: { taskId: task.id, agent: "other-bot", force: true } })
      expect(takeover.isError).not.toBe(true)

      const asked = jsonOf<{ question: { id: string } }>(
        await client.callTool({
          name: "ask_question",
          arguments: { taskId: task.id, question: "Should ice slow braking?", options: ["Yes", "No"], note: "ice" },
        }),
      )

      const ansSub = await events.subscribe<{ taskId: string; answer: string }>({
        name: "question.answered",
        arguments: { taskId: task.id },
        delivery: "poll",
      })
      expect(ansSub.deliveryMode).toBe("poll")

      store.answerQuestion(task.id, asked.question.id, "Yes")

      const ansEvent = await Promise.race([
        (async () => {
          for await (const ev of ansSub) {
            await ansSub.cancel()
            return ev
          }
          return undefined
        })(),
        new Promise<undefined>((_, reject) => setTimeout(() => reject(new Error("timed out waiting for poll event")), 5000)),
      ])
      expect(ansEvent?.data.answer).toBe("Yes")

      // Direct non-PR task completes with fetch: false.
      await client.callTool({ name: "complete_task", arguments: { taskId: buildTask.id, summary: "Built jump." } })
      expect(refreshCalls.at(-1)).toEqual({ fetch: false })

      // Draft PR task completes with fetch: true so the newly opened PR appears immediately.
      await client.callTool({
        name: "complete_task",
        arguments: { taskId: task.id, summary: "Drafted plan for ice.", changed: ["ice"], pr: 42 },
      })
      expect(store.getTask(task.id)?.status).toBe("done")
      expect(refreshCalls.at(-1)).toEqual({ fetch: true })

      // Agreeing to PR #42 sets agreementPending -> work_on_next_task picks it up with stamping instructions!
      store.agreeTask(task.id, "2026-02-12")
      const agreePrompt = await client.getPrompt({ name: "work_on_next_task" })
      const agreeText = (agreePrompt.messages[0]?.content as { text: string }).text
      expect(agreeText).toContain("Agreed: 2026-02-12")
      expect(agreeText).toContain("pull request #42")

      // Agent claims the pending PR agreement -> work_on_next_task skips it while working; resendAgreement returns it for pickup!
      const claimAgreed = await client.callTool({ name: "claim_task", arguments: { taskId: task.id, agent: "dropped-bot" } })
      expect(claimAgreed.isError).not.toBe(true)
      const whileClaimed = await client.getPrompt({ name: "work_on_next_task" })
      expect((whileClaimed.messages[0]?.content as { text: string }).text).toContain("no queued workbench tasks")

      store.resendAgreement(task.id)
      const resentPrompt = await client.getPrompt({ name: "work_on_next_task" })
      const resentText = (resentPrompt.messages[0]?.content as { text: string }).text
      expect(resentText).toContain("Agreed: 2026-02-12")
      expect(resentText).toContain("pull request #42")

      const reclaimAgreed = await client.callTool({ name: "claim_task", arguments: { taskId: task.id, agent: "other-bot" } })
      expect(reclaimAgreed.isError).not.toBe(true)
      await client.callTool({ name: "complete_task", arguments: { taskId: task.id, summary: "Stamped Agreed: 2026-02-12 on PR #42." } })
      expect(store.getTask(task.id)?.agreementPending).toBeUndefined()
      expect(refreshCalls.at(-1)).toEqual({ fetch: true })

      const refreshed = jsonOf<{ refreshed: boolean; via: string }>(await client.callTool({ name: "refresh_wall", arguments: { fetch: false } }))
      expect(refreshed).toMatchObject({ refreshed: true, via: "server" })
    } finally {
      await client.close()
    }
  })

  it("runs `mechanics mcp` over stdio (including store-based refresh_wall) and `mechanics watch` as NDJSON", async () => {
    const bin = resolve(import.meta.dirname, "../../bin/mechanics.js")
    const stopChild = (child: ReturnType<typeof spawn>) =>
      new Promise<void>((done) => {
        if (child.exitCode !== null || child.signalCode !== null) return done()
        const force = setTimeout(() => {
          try {
            child.kill("SIGKILL")
          } catch {
            // ignore
          }
          done()
        }, 3000)
        child.once("close", () => {
          clearTimeout(force)
          done()
        })
        try {
          child.stdin?.end()
          child.kill()
        } catch {
          clearTimeout(force)
          done()
        }
      })

    const watchLines = await new Promise<string[]>((ok, fail) => {
      const child = spawn(process.execPath, [bin, "watch", "--from-start", "--event", "task.created"], {
        cwd: game.root,
        stdio: ["ignore", "pipe", "pipe"],
      })
      let buf = ""
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        void stopChild(child).then(() => fail(new Error(`watch timed out; stdout=${buf}`)))
      }, 8000)
      child.stdout.on("data", (chunk: Buffer) => {
        if (settled) return
        buf += chunk.toString("utf8")
        const lines = buf.trim().split("\n").filter(Boolean)
        if (lines.length > 0) {
          settled = true
          clearTimeout(timer)
          void stopChild(child).then(() => ok(lines))
        }
      })
      child.on("error", (e) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        void stopChild(child).then(() => fail(e))
      })
    })
    const parsedEvent = JSON.parse(watchLines[0]!) as { name: string; data: { taskId: string } }
    expect(parsedEvent.name).toBe("task.created")
    expect(parsedEvent.data.taskId).toBeTruthy()

    // Verify `mechanics mcp` speaks JSON-RPC over stdio and refresh_wall writes a store refresh signal.
    const replies = await new Promise<Record<string, unknown>[]>((ok, fail) => {
      const child = spawn(process.execPath, [bin, "mcp"], {
        cwd: game.root,
        stdio: ["pipe", "pipe", "pipe"],
      })
      let buf = ""
      let stderr = ""
      let settled = false
      const out: Record<string, unknown>[] = []
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        void stopChild(child).then(() => fail(new Error(`stdio mcp timed out; stdout=${buf}; stderr=${stderr}`)))
      }, 10_000)
      child.stderr.on("data", (c: Buffer) => {
        stderr += c.toString("utf8")
      })
      child.stdout.on("data", (chunk: Buffer) => {
        if (settled) return
        buf += chunk.toString("utf8")
        const lines = buf.split("\n")
        buf = lines.pop() ?? ""
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed.startsWith("{")) continue
          try {
            const msg = JSON.parse(trimmed) as Record<string, unknown>
            out.push(msg)
            if (msg["id"] === 1) {
              child.stdin.write(
                `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n` +
                  `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "refresh_wall", arguments: { fetch: false } } })}\n`,
              )
            } else if (msg["id"] === 2) {
              settled = true
              clearTimeout(timer)
              void stopChild(child).then(() => ok(out))
              return
            }
          } catch {
            // partial
          }
        }
      })
      const initReq = {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2026-07-28",
          capabilities: {},
          clientInfo: { name: "stdio-smoke", version: "1.0.0" },
        },
      }
      child.stdin.write(`${JSON.stringify(initReq)}\n`)
    })
    const initReply = replies.find((r) => r["id"] === 1)!
    expect((initReply["result"] as { serverInfo?: { name?: string } })?.serverInfo?.name).toBe("game-mechanics")
    const refreshReply = replies.find((r) => r["id"] === 2)!
    const refreshPayload = jsonOf<{ refreshed: boolean; requested: boolean; via: string }>(
      refreshReply["result"] as { content?: { type: string; text?: string }[] },
    )
    expect(refreshPayload).toMatchObject({ refreshed: false, requested: true, via: "store" })
    expect(store.getRefreshSignal().requestedAt).toBeTruthy()
  })
})

describe("workbench server integration (agreed stamping, agentConnected, disk mechanics.changed, cross-process refresh)", () => {
  let game: Hopper
  let srv: WorkbenchServer

  beforeAll(async () => {
    game = hopper()
    srv = await startWorkbenchServer({
      root: game.root,
      port: 0,
      offline: true,
      pulls: game.pulls,
      eventsOptions: { checkIntervalMs: 40, defaultNextPollMs: 100 },
    })
  }, 60_000)

  afterAll(async () => {
    await srv.close()
    game.end()
  })

  it("separates agentConnected from eventSubscriberActive and stamps agreed only on direct draft/plan changed mechanics", async () => {
    // Before any MCP client calls /mcp, both agentConnected and eventSubscriberActive are false.
    const beforeTasks = (await (await fetch(`${srv.url}/api/tasks`)).json()) as {
      agentConnected: boolean
      eventSubscriberActive: boolean
    }
    expect(beforeTasks.agentConnected).toBe(false)
    expect(beforeTasks.eventSubscriberActive).toBe(false)

    // 1. A `review` task touching `ghost` must NOT stamp agreed on disk when marked done.
    const revCreated = (await (
      await fetch(`${srv.url}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "review", delivery: "direct", title: "Review ghost", notes: ["ghost"], prompt: "Review it." }),
      })
    ).json()) as { task: { id: string } }
    srv.store.completeTask(revCreated.task.id, { summary: "Looks fine.", changed: ["ghost"] })
    const revAgreed = (await (
      await fetch(`${srv.url}/api/tasks/${revCreated.task.id}/agree`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: "2026-02-12" }),
      })
    ).json()) as { stamped: string[] }
    expect(revAgreed.stamped).toEqual([])
    expect(readFileSync(join(game.root, "docs/mechanics/ghost.md"), "utf8")).not.toContain("agreed: 2026-02-12")

    // 2. A `draft-pr` task with a branch (and no pr yet) must NOT stamp local files and MUST mark agreementPending.
    const prTask = (await (
      await fetch(`${srv.url}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "plan", delivery: "draft-pr", title: "Plan ghost", notes: ["ghost"], prompt: "Plan ghost." }),
      })
    ).json()) as { task: { id: string } }
    srv.store.completeTask(prTask.task.id, { summary: "Opened branch.", branch: "plan/ghost", changed: ["ghost"] })
    const prAgreed = (await (
      await fetch(`${srv.url}/api/tasks/${prTask.task.id}/agree`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: "2026-02-12" }),
      })
    ).json()) as { stamped: string[]; task: { agreementPending?: boolean } }
    expect(prAgreed.stamped).toEqual([])
    expect(prAgreed.task.agreementPending).toBe(true)
    expect(readFileSync(join(game.root, "docs/mechanics/ghost.md"), "utf8")).not.toContain("agreed: 2026-02-12")
    // Claiming and re-sending via HTTP restores status=done so work_on_next_task picks it up again.
    srv.store.claimTask(prTask.task.id, { agent: "dropped-bot" })
    const prResentRes = await fetch(`${srv.url}/api/tasks/${prTask.task.id}/agree`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resend: true }),
    })
    expect(prResentRes.status).toBe(200)
    const prResent = (await prResentRes.json()) as { stamped: string[]; task: { status: string; agreementPending?: boolean; agent?: string } }
    expect(prResent.stamped).toEqual([])
    expect(prResent.task.status).toBe("done")
    expect(prResent.task.agreementPending).toBe(true)
    expect(prResent.task.agent).toBeUndefined()

    // 3. A direct `plan` task with notes ["ice", "run"] where agent only changed ["ice"] stamps ONLY `ice` (not `run`).
    const createdRes = await fetch(`${srv.url}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        intent: "plan",
        delivery: "direct",
        title: "Plan ice directly",
        notes: ["ice", "run"],
        remarkIds: ["rm1"],
        prompt: "Write a plan for ice directly.",
      }),
    })
    expect(createdRes.status).toBe(201)
    const created = (await createdRes.json()) as { task: { id: string }; agentConnected: boolean; eventSubscriberActive: boolean }
    expect(created.agentConnected).toBe(false)
    expect(created.eventSubscriberActive).toBe(false)
    // Agreeing while the task is still working must be refused (409) so agreement is never lost on complete_task.
    srv.store.claimTask(created.task.id, { agent: "hopper-bot" })
    const prematureRes = await fetch(`${srv.url}/api/tasks/${created.task.id}/agree`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ on: "2026-02-12" }),
    })
    expect(prematureRes.status).toBe(409)
    expect(((await prematureRes.json()) as { error: string }).error).toMatch(/while it is working/i)
    expect(srv.store.getTask(created.task.id)?.agreedAt).toBeUndefined()
    expect(readFileSync(join(game.root, "docs/mechanics/ice.md"), "utf8")).not.toContain("agreed: 2026-02-12")

    srv.store.completeTask(created.task.id, { summary: "Wrote ice plan.", changed: ["ice"] })

    const agreeRes = await fetch(`${srv.url}/api/tasks/${created.task.id}/agree`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ on: "2026-02-12" }),
    })
    expect(agreeRes.status).toBe(200)
    const agreed = (await agreeRes.json()) as { stamped: string[]; overview?: { mechanics: Record<string, { agreed?: string }> } }
    expect(agreed.stamped).toEqual(["ice"])
    expect(agreed.overview?.mechanics["ice"]?.agreed).toBe("2026-02-12")
    expect(readFileSync(join(game.root, "docs/mechanics/ice.md"), "utf8")).toContain("agreed: 2026-02-12")
    expect(readFileSync(join(game.root, "docs/mechanics/run.md"), "utf8")).not.toContain("agreed: 2026-02-12")

    // Calling a regular MCP tool sets agentConnected=true while eventSubscriberActive stays FALSE!
    const events = new EventsClientExtension({ pollIntervalFloorMs: 50 })
    const client = new Client({ name: "probe", version: "1.0.0" }, { versionNegotiation: { mode: "auto" }, extensions: [events] })
    await client.connect(new StreamableHTTPClientTransport(new URL(srv.mcpUrl)))
    try {
      await client.callTool({ name: "list_tasks", arguments: {} })
      const afterTool = (await (await fetch(`${srv.url}/api/tasks`)).json()) as {
        agentConnected: boolean
        eventSubscriberActive: boolean
      }
      expect(afterTool.agentConnected).toBe(true)
      expect(afterTool.eventSubscriberActive).toBe(false)

      // Subscribing to SEP-3415 events turns eventSubscriberActive=true!
      const sub = await events.subscribe({ name: "task.created", delivery: "push" })
      try {
        const afterSub = (await (await fetch(`${srv.url}/api/tasks`)).json()) as {
          agentConnected: boolean
          eventSubscriberActive: boolean
        }
        expect(afterSub.eventSubscriberActive).toBe(true)
      } finally {
        await sub.cancel()
      }
    } finally {
      await client.close()
    }
  })

  it("emits mechanics.changed (kind: files) on external disk edits and refreshes on cross-process store signal", async () => {
    const startCursor = srv.store.queryEvents({ cursor: null }).cursor
    const ghostPath = join(game.root, "docs/mechanics/ghost.md")
    const before = readFileSync(ghostPath, "utf8")
    try {
      writeFileSync(ghostPath, before.replace("best time.", "best ghost time."))
      // Wait for watcher debounce (180ms) to emit mechanics.changed.
      let found = false
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 80))
        const evs = srv.store.queryEvents({ name: "mechanics.changed", cursor: startCursor }).events
        if (evs.some((e) => e.data["kind"] === "files" && Array.isArray(e.data["files"]) && (e.data["files"] as string[]).includes("docs/mechanics/ghost.md"))) {
          found = true
          break
        }
      }
      expect(found).toBe(true)
    } finally {
      writeFileSync(ghostPath, before)
    }

    // Open an SSE stream and verify a cross-process store.requestRefresh() triggers an SSE `overview` event.
    const ctrl = new AbortController()
    const sseRes = await fetch(`${srv.url}/api/events`, { signal: ctrl.signal })
    const reader = sseRes.body!.getReader()
    const dec = new TextDecoder()
    let seenOverview = false
    const reading = (async () => {
      let buf = ""
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        if (buf.includes("event: overview")) {
          seenOverview = true
          ctrl.abort()
          break
        }
      }
    })().catch(() => {})

    await new Promise((r) => setTimeout(r, 80))
    srv.store.requestRefresh({ fetch: false })
    await Promise.race([reading, new Promise((r) => setTimeout(r, 2500))])
    ctrl.abort()
    expect(seenOverview).toBe(true)
  })
})
