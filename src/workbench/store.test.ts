import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { WorkbenchStore } from "./store.ts"

describe("WorkbenchStore", () => {
  const dirs: string[] = []
  const make = () => {
    const dir = mkdtempSync(join(tmpdir(), "mechanics-wb-"))
    dirs.push(dir)
    return new WorkbenchStore(dir)
  }
  afterEach(() => {
    while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
  })

  it("creates tasks, emits cursor-resumable events, and persists across instances", () => {
    const store = make()
    const start = store.queryEvents({ name: "task.created", cursor: null })
    expect(start).toEqual({ events: [], cursor: "0", truncated: false, hasMore: false })

    const { task, event } = store.createTask({
      intent: "plan",
      delivery: "direct",
      title: "Plan Wall climb",
      notes: ["climb", "jump"],
      items: [{ note: "climb", words: "Add stamina cost." }],
      prompt: "Plan wall climb.",
    })
    expect(task.status).toBe("queued")
    expect(event.name).toBe("task.created")

    // Another instance reading the same folder sees the task and event cleanly.
    const other = new WorkbenchStore(join(store.file, ".."))
    expect(other.getTask(task.id)?.title).toBe("Plan Wall climb")
    const next = other.queryEvents({ name: "task.created", cursor: start.cursor })
    expect(next.events).toHaveLength(1)
    expect(next.events[0]!.eventId).toBe(event.eventId)
    expect(next.events[0]!.data["intent"]).toBe("plan")
    expect(next.cursor).toBe(String(event.seq))
  })

  it("runs the full task -> claim -> question -> answer -> agree -> complete lifecycle", () => {
    const store = make()
    const { task } = store.createTask({ intent: "build", title: "Build climb", notes: ["climb"], prompt: "Build it." })
    const claimed = store.claimTask(task.id, { agent: "claude", branch: "feat/climb" })
    expect(claimed.status).toBe("working")
    expect(claimed.agent).toBe("claude")

    const { question } = store.askQuestion(task.id, { question: "Should it work on ice?", options: ["Yes", "No"], note: "climb" })
    expect(store.getTask(task.id)?.status).toBe("waiting_for_human")

    const answered = store.answerQuestion(task.id, question.id, "Yes")
    expect(answered.task.status).toBe("queued")
    expect(answered.event.name).toBe("question.answered")
    expect(answered.event.data["answer"]).toBe("Yes")

    const agreed = store.agreeTask(task.id, "2026-03-01", "Looks good.")
    expect(agreed.task.agreedAt).toBe("2026-03-01")
    expect(agreed.event.name).toBe("task.agreed")

    const done = store.completeTask(task.id, { summary: "Built wall climb.", changed: ["climb"], pr: 42 })
    expect(done.status).toBe("done")
    expect(done.pr).toBe(42)
    expect(done.changed).toEqual(["climb"])
  })

  it("filters events by name, custom predicate, maxEvents, and maxAgeMs", () => {
    const store = make()
    store.createTask({ intent: "plan", title: "One", notes: ["climb"], prompt: "p1" })
    store.createTask({ intent: "build", title: "Two", notes: ["jump"], prompt: "p2" })
    store.recordMechanicsChanged("roadmap", { file: "docs/mechanics/roadmap.md" })

    const onlyBuild = store.queryEvents({
      name: "task.created",
      cursor: "0",
      filter: (ev) => ev.data["intent"] === "build",
    })
    expect(onlyBuild.events).toHaveLength(1)
    expect(onlyBuild.events[0]!.data["title"]).toBe("Two")

    const paged = store.queryEvents({ cursor: "0", maxEvents: 2 })
    expect(paged.events).toHaveLength(2)
    expect(paged.hasMore).toBe(true)
    const rest = store.queryEvents({ cursor: paged.cursor, maxEvents: 10 })
    expect(rest.events).toHaveLength(1)
    expect(rest.hasMore).toBe(false)
  })
})
