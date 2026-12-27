import { createServer, type Server as HttpServer } from "node:http"
import { join } from "node:path"
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events"
import { toNodeHandler } from "@modelcontextprotocol/node"
import { createMcpHandler } from "@modelcontextprotocol/server"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { hopper, type Hopper } from "../overview/hopper.fixture.ts"
import { WorkbenchStore } from "../workbench/store.ts"
import { createMechanicsMcp } from "./server.ts"

const textOf = (res: { content?: unknown[] }) => {
  const first = (res.content ?? [])[0] as { type?: string; text?: string } | undefined
  return first?.text ?? ""
}

const jsonOf = <T = Record<string, unknown>>(res: { content?: unknown[] }): T => {
  const txt = textOf(res)
  const at = txt.indexOf("{")
  return JSON.parse(at >= 0 ? txt.slice(at) : txt) as T
}

describe("MCP server with SEP-3415 Events", () => {
  let game: Hopper
  let store: WorkbenchStore
  let http: HttpServer
  let url: URL
  let closeMcp: () => Promise<void>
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
      eventsOptions: { checkIntervalMs: 40, defaultNextPollMs: 100, heartbeatMs: 5000 },
    })
    const handler = createMcpHandler(factory)
    closeMcp = handler.close
    const nodeHandler = toNodeHandler(handler)
    http = createServer((req, res) => {
      void nodeHandler(req, res)
    })
    await new Promise<void>((ok) => http.listen(0, "127.0.0.1", () => ok()))
    const addr = http.address()
    const port = typeof addr === "object" && addr ? addr.port : 0
    url = new URL(`http://127.0.0.1:${port}/mcp`)
  }, 60_000)

  afterAll(async () => {
    await closeMcp?.()
    await new Promise<void>((ok) => http?.close(() => ok()))
    game?.end()
  })

  it("negotiates modern 2026-07-28, advertises SEP-3415 Events, and serves tools, resources, and prompts", async () => {
    const events = new EventsClientExtension({ pollIntervalFloorMs: 50 })
    const client = new Client({ name: "test-modern", version: "1.0.0" }, { versionNegotiation: { mode: "auto" }, extensions: [events] })
    await client.connect(new StreamableHTTPClientTransport(url))
    try {
      expect(events.supported).toBe(true)
      const listed = await events.list()
      expect(listed.events.map((e) => e.name).sort()).toEqual([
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

      const prompt = await client.getPrompt({ name: "watch_workbench" })
      expect(prompt.messages[0]?.content.type).toBe("text")
    } finally {
      await client.close()
    }
  })

  it("also serves legacy 2025-11-25 clients over the same endpoint", async () => {
    // Default Client uses the legacy 2025 initialize handshake unless versionNegotiation is set to auto.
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

  it("delivers filtered push events for tasks and poll events for answers while tools update live state", async () => {
    const events = new EventsClientExtension({ pollIntervalFloorMs: 50 })
    const client = new Client({ name: "test-agent", version: "1.0.0" }, { versionNegotiation: { mode: "auto" }, extensions: [events] })
    await client.connect(new StreamableHTTPClientTransport(url))
    try {
      // Subscribe via push, filtered to `plan` tasks only.
      const sub = await events.subscribe<{ taskId: string; intent: string; title: string }>({
        name: "task.created",
        arguments: { intent: "plan" },
        delivery: "push",
      })
      expect(sub.deliveryMode).toBe("push")

      // Emit a `build` task (should be filtered out) followed by a `plan` task (should arrive).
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

      // Agent claims the task, asks a question, and waits on question.answered via poll.
      await client.callTool({ name: "claim_task", arguments: { taskId: task.id, agent: "hopper-bot", branch: "plan/ice" } })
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
    } finally {
      await client.close()
    }
  })

  it("runs `mechanics mcp` over stdio and `mechanics watch` as NDJSON", async () => {
    const { spawn } = await import("node:child_process")
    const { resolve } = await import("node:path")
    const bin = resolve(import.meta.dirname, "../../bin/mechanics.js")

    // 1. Verify `mechanics watch --from-start` emits existing events as NDJSON lines.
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

    // 2. Verify `mechanics mcp` speaks JSON-RPC over stdio (initialize + tools/list).
    const mcpReply = await new Promise<Record<string, unknown>>((ok, fail) => {
      const child = spawn(process.execPath, [bin, "mcp"], {
        cwd: game.root,
        stdio: ["pipe", "pipe", "pipe"],
      })
      let buf = ""
      let stderr = ""
      const timer = setTimeout(() => {
        child.kill()
        fail(new Error(`stdio mcp timed out; stdout=${buf}; stderr=${stderr}`))
      }, 10_000)
      child.stderr.on("data", (c: Buffer) => {
        stderr += c.toString("utf8")
      })
      child.stdout.on("data", (chunk: Buffer) => {
        buf += chunk.toString("utf8")
        for (const line of buf.split("\n")) {
          const trimmed = line.trim()
          if (!trimmed.startsWith("{")) continue
          try {
            const msg = JSON.parse(trimmed) as Record<string, unknown>
            if (msg["id"] === 1) {
              clearTimeout(timer)
              child.kill()
              ok(msg)
              return
            }
          } catch {
            // partial line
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
    expect((mcpReply["result"] as { serverInfo?: { name?: string } })?.serverInfo?.name).toBe("game-mechanics")
  })
})
