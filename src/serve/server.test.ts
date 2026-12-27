import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { hopper, type Hopper } from "../overview/hopper.fixture.ts"
import type { Overview } from "../overview/types.ts"
import { startLiveServer, type LiveServer } from "./server.ts"

describe("mechanics serve (live local map + safe owner edits)", () => {
  let game: Hopper
  let srv: LiveServer
  const watchedFiles: string[][] = []

  beforeAll(async () => {
    game = hopper()
    srv = await startLiveServer({
      root: game.root,
      port: 0,
      offline: true,
      pulls: game.pulls,
      onFilesChanged: (files) => watchedFiles.push(files),
    })
  }, 60_000)

  afterAll(async () => {
    await srv?.close()
    game?.end()
  })

  it("serves live map HTML, local and main overviews, SSE stream, favicon 204, and blocks bad origins/hosts", async () => {
    const page = await fetch(srv.url)
    expect(page.status).toBe(200)
    const body = await page.text()
    expect(body).toContain('id="data"')
    expect(body).toContain('id="live"')

    const ovLocal = (await (await fetch(`${srv.url}/api/overview?source=local`)).json()) as Overview
    expect(ovLocal.title).toBe("Hopper")
    expect(ovLocal.source).toBe("local")
    expect(ovLocal.local?.branch).toBe("main")
    expect(ovLocal.local?.dirty).toBe(false)

    const ovMain = await fetch(`${srv.url}/api/overview?source=main`, { headers: { Origin: srv.url } })
    expect(ovMain.status).toBe(200)
    expect(((await ovMain.json()) as Overview).source).toBe("main")

    const fav = await fetch(`${srv.url}/favicon.ico`)
    expect(fav.status).toBe(204)

    const ac = new AbortController()
    const sseRes = await fetch(`${srv.url}/api/events`, { signal: ac.signal })
    expect(sseRes.status).toBe(200)
    const firstChunk = new TextDecoder().decode((await sseRes.body!.getReader().read()).value)
    ac.abort()
    expect(firstChunk).toContain("event: ready")

    // Cross-origin and opaque null origins must be refused.
    expect((await fetch(`${srv.url}/api/overview`, { headers: { Origin: "https://evil.example" } })).status).toBe(403)
    expect((await fetch(`${srv.url}/api/overview`, { headers: { Origin: "null" } })).status).toBe(403)
  })

  it("supports safe owner edits (agreed, roadmap reorder with 409 guard, new idea) without duplicate watcher rebuilds", async () => {
    const beforeWatched = watchedFiles.length
    const initialOv = (await (await fetch(`${srv.url}/api/overview?source=local`)).json()) as Overview
    const staleHash = initialOv.roadmapHash!
    expect(staleHash).toBeTruthy()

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
      body: JSON.stringify({ order: [1, 0, 2], expectedHash: staleHash }),
    })
    expect(roadRes.status).toBe(200)
    const roadJson = (await roadRes.json()) as { overview: Overview }
    expect(roadJson.overview.roadmap[0]?.id).toBe("climb")
    expect(roadJson.overview.roadmapHash).not.toBe(staleHash)

    // Reusing the stale hash must fail with 409 Conflict and return a fresh overview without modifying the file.
    const conflictRes = await fetch(`${srv.url}/api/edit/roadmap`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: [2, 1, 0], expectedHash: staleHash }),
    })
    expect(conflictRes.status).toBe(409)
    const conflictJson = (await conflictRes.json()) as { error: string; overview: Overview }
    expect(conflictJson.error).toMatch(/changed on disk/)
    expect(conflictJson.overview.roadmap[0]?.id).toBe("climb")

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

    // Wait past debounce window: our own writes must not echo back as external watcher changes.
    await new Promise((r) => setTimeout(r, 350))
    expect(watchedFiles.slice(beforeWatched)).toEqual([])
  })

  it("watches game code changes so new check contradictions appear without manual refresh", async () => {
    const flagsFile = join(game.root, "src/flags.gd")
    const before = readFileSync(flagsFile, "utf8")
    const prevCount = watchedFiles.length
    try {
      // Flip climbing switch in game code while climb mechanic is still `off` -> triggers contradiction.
      writeFileSync(flagsFile, before.replace("climbing := false", "climbing := true"))
      const deadline = Date.now() + 2500
      while (watchedFiles.length === prevCount && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50))
      }
      expect(watchedFiles.length).toBeGreaterThan(prevCount)
      const ov = (await (await fetch(`${srv.url}/api/overview?source=local`)).json()) as Overview
      expect(ov.problems.some((p) => p.id === "climb")).toBe(true)
    } finally {
      writeFileSync(flagsFile, before)
    }
  })

  it("watches git commits and branch switches so branch name and dirty state update automatically", async () => {
    // Wait briefly for the flags.gd restore debounce from the previous test to settle.
    await new Promise((r) => setTimeout(r, 280))
    const ac = new AbortController()
    const sseRes = await fetch(`${srv.url}/api/events`, { signal: ac.signal })
    const reader = sseRes.body!.getReader()
    const dec = new TextDecoder()
    // Read initial ready event.
    await reader.read()

    const waitForOverviewEvent = async (timeoutMs = 2500) => {
      let buf = ""
      const timer = setTimeout(() => ac.abort(), timeoutMs)
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) return buf
          buf += dec.decode(value, { stream: true })
          if (buf.includes("event: overview")) return buf
        }
      } finally {
        clearTimeout(timer)
      }
    }

    try {
      // Commit our dirty owner edits on a new branch -> git HEAD + refs/heads + index change.
      srv.repo.git("checkout", "-b", "feature/watched")
      srv.repo.git("add", "-A")
      srv.repo.git("-c", "user.name=Hopper", "-c", "user.email=hopper@example.com", "commit", "-m", "Commit watched edits")

      const eventText = await waitForOverviewEvent()
      expect(eventText).toContain("event: overview")

      const ov = (await (await fetch(`${srv.url}/api/overview?source=local`)).json()) as Overview
      expect(ov.local?.branch).toBe("feature/watched")
      expect(ov.local?.dirty).toBe(false)
    } finally {
      ac.abort()
    }
  })
})
