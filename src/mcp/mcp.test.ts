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
  let refreshCalls = 0

  beforeAll(async () => {
    game = hopper()
    store = new WorkbenchStore(join(game.root, ".git", "mechanics"))
    const { factory } = createMechanicsMcp({
      root: game.root,
      folder: "docs/mechanics",
      store,
      onRefresh: () => {
        refreshCalls++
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

  it("delivers filtered push/poll events, enforces claim_task guards, and runs refresh_wall via server", async () => {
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

      store.createTask({ intent: "build", title: "Build jump", notes: ["jump"], prompt: "Build it." })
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

      const beforeRefresh = refreshCalls
      await client.callTool({ name: "complete_task", arguments: { taskId: task.id, summary: "Drafted plan for ice.", changed: ["ice"] } })
      expect(store.getTask(task.id)?.status).toBe("done")
      expect(refreshCalls).toBe(beforeRefresh + 1)

      const refreshed = jsonOf<{ refreshed: boolean; via: string }>(await client.callTool({ name: "refresh_wall", arguments: { fetch: false } }))
      expect(refreshed).toMatchObject({ refreshed: true, via: "server" })
    } finally {
      await client.close()
    }
  })

  it("runs `mechanics mcp` over stdio (including store-based refresh_wall) and `mechanics watch` as NDJSON", async () => {
    const bin = resolve(import.meta.dirname, "../../bin/mechanics.js")

    const watchLines = await new Promise<string[]>((ok, fail) => {
      const child = spawn(process.execPath, [bin, "watch", "--from-start", "--event", "task.created"], {
        cwd: game.root,
        stdio: ["ignore", "pipe", "pipe"],
      })
      let buf = ""
      const timer = setTimeout(() => {
        child.kill()
        fail(new Error(`watch timed out; stdout=${buf}`))
      }, 8000)
      child.stdout.on("data", (chunk: Buffer) => {
        buf += chunk.toString("utf8")
        const lines = buf.trim().split("\n").filter(Boolean)
        if (lines.length > 0) {
          clearTimeout(timer)
          child.kill()
          ok(lines)
        }
      })
      child.on("error", (e) => {
        clearTimeout(timer)
        fail(e)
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
      const out: Record<string, unknown>[] = []
      const timer = setTimeout(() => {
        child.kill()
        fail(new Error(`stdio mcp timed out; stdout=${buf}; stderr=${stderr}`))
      }, 10_000)
      child.stderr.on("data", (c: Buffer) => {
        stderr += c.toString("utf8")
      })
      child.stdout.on("data", (chunk: Buffer) => {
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
              clearTimeout(timer)
              child.kill()
              ok(out)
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

  it("reports honest agentConnected status and stamps agreed date on local/direct tasks", async () => {
    // Before any MCP client calls /mcp, agentConnected is false.
    const beforeTasks = (await (await fetch(`${srv.url}/api/tasks`)).json()) as { agentConnected: boolean }
    expect(beforeTasks.agentConnected).toBe(false)

    // Create a local direct task for `ice`.
    const createdRes = await fetch(`${srv.url}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        intent: "plan",
        delivery: "direct",
        title: "Plan ice directly",
        notes: ["ice"],
        remarkIds: ["rm1"],
        prompt: "Write a plan for ice directly.",
      }),
    })
    expect(createdRes.status).toBe(201)
    const created = (await createdRes.json()) as { task: { id: string }; agentConnected: boolean }
    expect(created.agentConnected).toBe(false)

    // Agreeing a direct (non-PR) task stamps `agreed: 2026-02-12` into docs/mechanics/ice.md on disk!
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

    // Once an MCP client talks to /mcp, agentConnected becomes true.
    const client = new Client({ name: "probe", version: "1.0.0" })
    await client.connect(new StreamableHTTPClientTransport(new URL(srv.mcpUrl)))
    try {
      await client.callTool({ name: "list_tasks", arguments: {} })
      const afterTasks = (await (await fetch(`${srv.url}/api/tasks`)).json()) as { agentConnected: boolean }
      expect(afterTasks.agentConnected).toBe(true)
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
