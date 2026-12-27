import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { hopper, type Hopper } from "../overview/hopper.fixture.ts"
import type { Overview } from "../overview/types.ts"
import { startWorkbenchServer, type WorkbenchServer } from "./server.ts"

describe("mechanics serve (HTTP workbench + /mcp)", () => {
  let game: Hopper
  let srv: WorkbenchServer

  beforeAll(async () => {
    game = hopper()
    srv = await startWorkbenchServer({
      root: game.root,
      port: 0,
      offline: true,
      pulls: game.pulls,
      eventsOptions: { checkIntervalMs: 40, defaultNextPollMs: 100, heartbeatMs: 5000 },
    })
  }, 60_000)

  afterAll(async () => {
    await srv?.close()
    game?.end()
  })

  it("serves the live map HTML, overview API with inline plans & local diff, and blocks bad origins", async () => {
    const page = await fetch(srv.url)
    expect(page.status).toBe(200)
    const body = await page.text()
    expect(body).toContain('id="data"')
    expect(body).toContain('id="live"')
    expect(body).toContain(srv.mcpUrl)

    const ov = (await (await fetch(`${srv.url}/api/overview?source=local`)).json()) as Overview
    expect(ov.title).toBe("Hopper")
    expect(ov.source).toBe("local")
    expect(ov.plans?.["docs/plans/1-climb.md"]?.title).toBe("Climb")
    expect(ov.local?.branch).toBe("main")
    expect(ov.local?.dirty).toBe(false)

    const ovMain = await fetch(`${srv.url}/api/overview?source=main`, { headers: { Origin: srv.url } })
    expect(ovMain.status).toBe(200)
    expect(((await ovMain.json()) as Overview).source).toBe("main")

    const fav = await fetch(`${srv.url}/favicon.ico`)
    expect(fav.status).toBe(204)

    const ac = new AbortController()
    const sseRes = await fetch(`${srv.url}/api/events`, { signal: ac.signal })
    expect(sseRes.status).toBe(200)
    const reader = sseRes.body!.getReader()
    const firstChunk = new TextDecoder().decode((await reader.read()).value)
    ac.abort()
    expect(firstChunk).toContain("event: ready")

    // Cross-origin browser request must be refused.
    const evil = await fetch(`${srv.url}/api/tasks`, { headers: { Origin: "https://evil.example" } })
    expect(evil.status).toBe(403)
  })

  it("supports direct owner edits (agreed, roadmap reorder, new idea) and exposes them in local diff", async () => {
    const agreedRes = await fetch(`${srv.url}/api/edit/agreed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "ice", date: "2026-03-15" }),
    })
    expect(agreedRes.status).toBe(200)
    const agreedJson = (await agreedRes.json()) as { agreed: string; overview: Overview }
    expect(agreedJson.agreed).toBe("2026-03-15")
    expect(agreedJson.overview.mechanics["ice"]?.agreed).toBe("2026-03-15")
    expect(agreedJson.overview.local?.dirty).toBe(true)

    const roadRes = await fetch(`${srv.url}/api/edit/roadmap`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: [1, 0, 2] }),
    })
    expect(roadRes.status).toBe(200)
    const roadJson = (await roadRes.json()) as { overview: Overview }
    expect(roadJson.overview.roadmap[0]?.id).toBe("climb")

    const ideaRes = await fetch(`${srv.url}/api/edit/idea`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Zip line", area: "moves", description: "Slide along overhead wires.", dependsOn: ["jump"] }),
    })
    expect(ideaRes.status).toBe(201)
    const ideaJson = (await ideaRes.json()) as { id: string; overview: Overview }
    expect(ideaJson.id).toBe("zip-line")
    expect(ideaJson.overview.mechanics["zip-line"]?.state).toBe("idea")
    expect(ideaJson.overview.local?.compared.stated.some((s) => s.id === "zip-line" && s.how === "added")).toBe(true)
  })

  it("bridges browser REST task dispatch <-> live MCP client via SEP-3415 push events", async () => {
    const events = new EventsClientExtension({ pollIntervalFloorMs: 50 })
    const client = new Client({ name: "harness", version: "1.0.0" }, { versionNegotiation: { mode: "auto" }, extensions: [events] })
    await client.connect(new StreamableHTTPClientTransport(new URL(srv.mcpUrl)))
    try {
      const sub = await events.subscribe<{ taskId: string; intent: string; notes: string[] }>({
        name: "task.created",
        delivery: "push",
      })
      const createdRes = await fetch(`${srv.url}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "plan",
          delivery: "direct",
          title: "Plan Zip line",
          notes: ["zip-line", "jump"],
          items: [{ note: "zip-line", words: "Work out speed and dismount rules." }],
          prompt: "Plan zip-line.",
        }),
      })
      expect(createdRes.status).toBe(201)
      const { task } = (await createdRes.json()) as { task: { id: string } }

      const got = await Promise.race([
        (async () => {
          for await (const ev of sub) {
            await sub.cancel()
            return ev
          }
          return undefined
        })(),
        new Promise<undefined>((_, reject) => setTimeout(() => reject(new Error("timed out")), 5000)),
      ])
      expect(got?.data.taskId).toBe(task.id)
      expect(got?.data.notes).toEqual(["zip-line", "jump"])

      await client.callTool({ name: "claim_task", arguments: { taskId: task.id, agent: "claude" } })
      const qRes = await client.callTool({
        name: "ask_question",
        arguments: { taskId: task.id, question: "Can players jump off mid-zip?", options: ["Yes", "No"] },
      })
      const qText = (qRes.content as { text?: string }[])[0]?.text ?? ""
      const qId = (JSON.parse(qText.slice(qText.indexOf("{"))) as { question: { id: string } }).question.id

      const listAfterAsk = (await (await fetch(`${srv.url}/api/tasks`)).json()) as {
        tasks: { id: string; status: string; questions: { id: string; question: string }[] }[]
      }
      const found = listAfterAsk.tasks.find((t) => t.id === task.id)
      expect(found?.status).toBe("waiting_for_human")
      expect(found?.questions[0]?.question).toBe("Can players jump off mid-zip?")

      const ansRes = await fetch(`${srv.url}/api/tasks/${encodeURIComponent(task.id)}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: qId, answer: "Yes" }),
      })
      expect(ansRes.status).toBe(200)

      await client.callTool({ name: "complete_task", arguments: { taskId: task.id, summary: "Plan written." } })
      const finalList = (await (await fetch(`${srv.url}/api/tasks`)).json()) as { tasks: { id: string; status: string; summary?: string }[] }
      expect(finalList.tasks.find((t) => t.id === task.id)?.status).toBe("done")
    } finally {
      await client.close()
    }
  })
})
