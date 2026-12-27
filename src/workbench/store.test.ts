import { execFile } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { afterEach, describe, expect, it } from "vitest"
import { WorkbenchCorruptError, WorkbenchStore, defaultDeliveryFor } from "./store.ts"

const execFileAsync = promisify(execFile)

describe("WorkbenchStore", () => {
  const dirs: string[] = []
  const makeStore = () => {
    const dir = mkdtempSync(join(tmpdir(), "wb-store-"))
    dirs.push(dir)
    return { dir, store: new WorkbenchStore(dir) }
  }
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
  })

  it("uses Draft PR default for draft/plan and direct default for build/review/ask", () => {
    expect(defaultDeliveryFor("draft")).toBe("draft-pr")
    expect(defaultDeliveryFor("plan")).toBe("draft-pr")
    expect(defaultDeliveryFor("build")).toBe("direct")
    expect(defaultDeliveryFor("review")).toBe("direct")
    expect(defaultDeliveryFor("ask")).toBe("direct")

    const { store } = makeStore()
    expect(store.createTask({ intent: "plan", title: "Plan ice", prompt: "Plan it." }).task.delivery).toBe("draft-pr")
    expect(store.createTask({ intent: "build", title: "Build ice", prompt: "Build it." }).task.delivery).toBe("direct")
    expect(store.createTask({ intent: "plan", delivery: "direct", title: "Quick plan", prompt: "Direct." }).task.delivery).toBe("direct")
  })

  it("tracks task lifecycle, questions, answers, agreement, and cursor-based events", () => {
    const { store } = makeStore()

    const initial = store.queryEvents({ cursor: null })
    expect(initial).toEqual({ events: [], cursor: "0", truncated: false, hasMore: false })

    const { task, event: created } = store.createTask({
      intent: "plan",
      title: "Plan Ice physics",
      notes: ["ice"],
      remarkIds: ["r1", "r2"],
      items: [{ note: "ice", words: "Make ice slippery." }],
      prompt: "Write a concise plan for ice.",
    })
    expect(task.status).toBe("queued")
    expect(task.delivery).toBe("draft-pr")
    expect(task.remarkIds).toEqual(["r1", "r2"])
    expect(created.name).toBe("task.created")
    expect(created.seq).toBe(1)

    const claimed = store.claimTask(task.id, { agent: "claude", branch: "plan/ice" })
    expect(claimed.status).toBe("working")
    expect(claimed.agent).toBe("claude")
    expect(claimed.branch).toBe("plan/ice")

    const { task: waiting, question } = store.askQuestion(task.id, {
      note: "ice",
      question: "Should slopes accelerate?",
      options: ["Yes", "No"],
    })
    expect(waiting.status).toBe("waiting_for_human")
    expect(question.options).toEqual(["Yes", "No"])

    const { task: resumed, event: answered } = store.answerQuestion(task.id, question.id, "Yes")
    expect(resumed.status).toBe("queued")
    expect(answered.name).toBe("question.answered")
    expect(answered.data["answer"]).toBe("Yes")

    const done = store.completeTask(task.id, { summary: "Drafted docs/plans/2-ice.md", changed: ["ice"], pr: 42 })
    expect(done.status).toBe("done")
    expect(done.pr).toBe(42)

    const { task: agreed, event: agreeEv } = store.agreeTask(task.id, "2026-02-12", "Looks good!")
    expect(agreed.agreedAt).toBe("2026-02-12")
    expect(agreeEv.name).toBe("task.agreed")

    const page1 = store.queryEvents({ cursor: "0", maxEvents: 2 })
    expect(page1.events.map((e) => e.name)).toEqual(["task.created", "question.answered"])
    expect(page1.hasMore).toBe(true)

    const page2 = store.queryEvents({ cursor: page1.cursor, maxEvents: 10 })
    expect(page2.events.map((e) => e.name)).toEqual(["task.agreed"])
    expect(page2.hasMore).toBe(false)
  })

  it("enforces claimTask state transitions and rejects double-claiming without force", () => {
    const { store } = makeStore()
    const { task } = store.createTask({ intent: "build", title: "Build climb", notes: ["climb"], prompt: "Build it." })

    store.claimTask(task.id, { agent: "agent-a" })
    // Re-claiming by the same agent is idempotent.
    expect(store.claimTask(task.id, { agent: "agent-a", branch: "feat/climb" }).branch).toBe("feat/climb")

    // Another agent cannot silently steal a working task without force: true.
    expect(() => store.claimTask(task.id, { agent: "agent-b" })).toThrow(/already claimed by agent-a/i)
    expect(() => store.claimTask(task.id, {})).toThrow(/already claimed by agent-a/i)

    // With force: true, takeover succeeds.
    expect(store.claimTask(task.id, { agent: "agent-b", force: true }).agent).toBe("agent-b")

    // Completed tasks cannot be re-claimed (even with force).
    store.completeTask(task.id, { summary: "Done." })
    expect(() => store.claimTask(task.id, { agent: "agent-c", force: true })).toThrow(/already done/i)

    // Cancelled tasks cannot be claimed or asked questions.
    const { task: t2 } = store.createTask({ intent: "ask", title: "Question", prompt: "Ask." })
    store.addFeedback(t2.id, "Never mind", { cancel: true })
    expect(() => store.claimTask(t2.id, { agent: "agent-a", force: true })).toThrow(/already cancelled/i)
    expect(() => store.askQuestion(t2.id, { question: "Still?" })).toThrow(/cancelled/i)
  })

  it("releases linked remarkIds back to unsent in persisted talk when a task is cancelled", () => {
    const { store } = makeStore()
    store.setTalk({
      remarks: [
        { id: "r1", words: "Fix skid", note: "run", sent: "2026-02-11" },
        { id: "r2", words: "Other comment", sent: "2026-02-11" },
      ],
      begun: {},
      agreed: {},
    })
    const { task } = store.createTask({
      intent: "draft",
      title: "Draft skid",
      notes: ["run"],
      remarkIds: ["r1"],
      prompt: "Draft it.",
    })
    store.addFeedback(task.id, "Cancel", { cancel: true })
    const talk = store.getTalk() as { remarks: { id: string; sent?: string }[] }
    expect(talk.remarks.find((r) => r.id === "r1")?.sent).toBeUndefined()
    expect(talk.remarks.find((r) => r.id === "r2")?.sent).toBe("2026-02-11")
  })

  it("refuses to overwrite corrupted workbench.json and leaves the damaged file intact", () => {
    const { store } = makeStore()
    const broken = "{not valid json"
    writeFileSync(store.file, broken, "utf8")

    expect(() => store.read()).toThrow(WorkbenchCorruptError)
    expect(() => store.createTask({ intent: "ask", title: "Test", prompt: "Test." })).toThrow(WorkbenchCorruptError)
    expect(readFileSync(store.file, "utf8")).toBe(broken)
  })

  it("tracks MCP client activity heartbeat and cross-process refresh signals", () => {
    const { store } = makeStore()
    expect(store.hasActiveMcpClient(60_000, 10_000)).toBe(false)
    store.touchMcpClient(10_000)
    expect(store.hasActiveMcpClient(60_000, 30_000)).toBe(true)
    expect(store.hasActiveMcpClient(60_000, 90_000)).toBe(false)

    const sig = store.requestRefresh({ fetch: true })
    expect(store.getRefreshSignal()).toEqual({ requestedAt: sig.requestedAt, fetch: true })
  })

  it("preserves every write under multi-process concurrent mutations via lockfile", { timeout: 20_000 }, async () => {
    const { dir, store } = makeStore()
    const storeUrl = new URL("./store.ts", import.meta.url).href
    const workerScript = `
      import { WorkbenchStore } from ${JSON.stringify(storeUrl)};
      const store = new WorkbenchStore(process.argv[1]);
      const worker = Number(process.argv[2]);
      for (let i = 0; i < 15; i++) {
        store.createTask({ intent: "ask", title: "w" + worker + "-" + i, prompt: "p" + i });
      }
    `
    await Promise.all(
      [0, 1, 2, 3].map((w) =>
        execFileAsync(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e", workerScript, dir, String(w)]),
      ),
    )
    const data = store.read()
    expect(data.tasks).toHaveLength(60)
    expect(data.events).toHaveLength(60)
    expect(data.nextSeq).toBe(61)
    expect(new Set(data.tasks.map((t) => t.title)).size).toBe(60)
  })
})
