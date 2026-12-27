import { execFile } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { afterEach, describe, expect, it } from "vitest"
import { WorkbenchCorruptError, WorkbenchStore, defaultDeliveryFor, localStampTargets } from "./store.ts"

const execFileAsync = promisify(execFile)

describe("WorkbenchStore", () => {
  const dirs: string[] = []
  const makeStore = () => {
    const dir = mkdtempSync(join(tmpdir(), "wb-store-"))
    dirs.push(dir)
    return { dir, store: new WorkbenchStore(dir) }
  }
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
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

    // Only direct draft/plan tasks without a PR stamp their agent-reported changed mechanics locally.
    expect(localStampTargets({ intent: "plan", delivery: "direct", changed: ["ice", "climb"] })).toEqual(["ice", "climb"])
    expect(localStampTargets({ intent: "draft", delivery: "direct", changed: ["ice"] })).toEqual(["ice"])
    expect(localStampTargets({ intent: "plan", delivery: "direct" })).toEqual([])
    expect(localStampTargets({ intent: "plan", delivery: "draft-pr", changed: ["ice"] })).toEqual([])
    expect(localStampTargets({ intent: "plan", delivery: "direct", pr: 42, changed: ["ice"] })).toEqual([])
    expect(localStampTargets({ intent: "review", delivery: "direct", changed: ["ice"] })).toEqual([])
    expect(localStampTargets({ intent: "ask", delivery: "direct", changed: ["ice"] })).toEqual([])
    expect(localStampTargets({ intent: "build", delivery: "direct", changed: ["ice"] })).toEqual([])
  })

  it("tracks task lifecycle, questions, answers, agreementPending, and cursor-based events", () => {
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

    // Agreeing a PR / draft-pr task marks agreementPending so an agent can claim and stamp Agreed: YYYY-MM-DD.
    const { task: agreed, event: agreeEv } = store.agreeTask(task.id, "2026-02-12", "Looks good!")
    expect(agreed.agreedAt).toBe("2026-02-12")
    expect(agreed.agreementPending).toBe(true)
    expect(agreeEv.name).toBe("task.agreed")

    const reclaimed = store.claimTask(task.id, { agent: "claude" })
    expect(reclaimed.status).toBe("working")
    expect(reclaimed.agreementPending).toBe(true)
    const cleared = store.completeTask(task.id, { summary: "Recorded Agreed: 2026-02-12 on PR #42." })
    expect(cleared.status).toBe("done")
    expect(cleared.agreementPending).toBeUndefined()

    const page1 = store.queryEvents({ cursor: "0", maxEvents: 2 })
    expect(page1.events.map((e) => e.name)).toEqual(["task.created", "question.answered"])
    expect(page1.hasMore).toBe(true)

    const page2 = store.queryEvents({ cursor: page1.cursor, maxEvents: 10 })
    expect(page2.events.map((e) => e.name)).toEqual(["task.agreed"])
    expect(page2.hasMore).toBe(false)
  })

  it("enforces claimTask and agreeTask state transitions and refuses updates/completion on cancelled tasks", () => {
    const { store } = makeStore()
    const { task } = store.createTask({ intent: "build", title: "Build climb", notes: ["climb"], prompt: "Build it." })

    // Cannot agree before the task is done (queued, working, or waiting_for_human).
    expect(() => store.agreeTask(task.id, "2026-02-12")).toThrow(/while it is queued/i)

    store.claimTask(task.id, { agent: "agent-a" })
    expect(() => store.agreeTask(task.id, "2026-02-12")).toThrow(/while it is working/i)
    // Re-claiming by the same agent is idempotent.
    expect(store.claimTask(task.id, { agent: "agent-a", branch: "feat/climb" }).branch).toBe("feat/climb")

    // Another agent cannot silently steal a working task without force: true.
    expect(() => store.claimTask(task.id, { agent: "agent-b" })).toThrow(/already claimed by agent-a/i)
    expect(() => store.claimTask(task.id, {})).toThrow(/already claimed by agent-a/i)

    // With force: true, takeover succeeds.
    expect(store.claimTask(task.id, { agent: "agent-b", force: true }).agent).toBe("agent-b")

    store.askQuestion(task.id, { question: "Include stamina?" })
    expect(() => store.agreeTask(task.id, "2026-02-12")).toThrow(/while it is waiting_for_human/i)

    // Completed tasks cannot be re-claimed (even with force) unless agreementPending is set.
    store.completeTask(task.id, { summary: "Done." })
    expect(() => store.claimTask(task.id, { agent: "agent-c", force: true })).toThrow(/already done/i)
    expect(store.agreeTask(task.id, "2026-02-12").task.agreedAt).toBe("2026-02-12")

    // Cancelled tasks cannot be claimed, asked questions, updated, completed, or agreed.
    const { task: t2 } = store.createTask({ intent: "ask", title: "Question", prompt: "Ask." })
    store.addFeedback(t2.id, "Never mind", { cancel: true })
    expect(() => store.claimTask(t2.id, { agent: "agent-a", force: true })).toThrow(/already cancelled/i)
    expect(() => store.askQuestion(t2.id, { question: "Still?" })).toThrow(/cancelled/i)
    expect(() => store.updateTask(t2.id, { status: "working", message: "Still going" })).toThrow(/cancelled/i)
    expect(() => store.completeTask(t2.id, { summary: "Resurrected" })).toThrow(/cancelled/i)
    expect(() => store.agreeTask(t2.id, "2026-02-12")).toThrow(/cancelled/i)

    // Human can still explicitly reopen a cancelled task via addFeedback({ reopen: true }).
    const { task: reopened } = store.addFeedback(t2.id, "Actually do it", { reopen: true })
    expect(reopened.status).toBe("queued")
    expect(store.claimTask(t2.id, { agent: "agent-a" }).status).toBe("working")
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

  it("tracks MCP client activity separately from active event subscribers and cross-process refresh signals", () => {
    const { store } = makeStore()
    expect(store.hasActiveMcpClient(60_000, 10_000)).toBe(false)
    expect(store.hasActiveEventSubscriber(15_000, 10_000)).toBe(false)

    store.touchMcpClient(10_000)
    expect(store.hasActiveMcpClient(60_000, 30_000)).toBe(true)
    expect(store.hasActiveEventSubscriber(15_000, 12_000)).toBe(false)
    expect(store.hasActiveMcpClient(60_000, 90_000)).toBe(false)

    store.touchEventSubscriber(20_000)
    expect(store.hasActiveEventSubscriber(15_000, 30_000)).toBe(true)
    expect(store.hasActiveEventSubscriber(15_000, 40_000)).toBe(false)

    const sig = store.requestRefresh({ fetch: true })
    expect(store.getRefreshSignal()).toEqual({ requestedAt: sig.requestedAt, fetch: true })
  })

  it("recovers promptly from a lockfile left behind by a crashed (dead-PID) process", async () => {
    const { store } = makeStore()
    // Spawn a short-lived process and wait for it to exit so its PID is guaranteed dead.
    const { stdout } = await execFileAsync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"])
    const deadPid = Number(stdout.trim())
    expect(deadPid).toBeGreaterThan(0)

    const lockPath = `${store.file}.lock`
    writeFileSync(lockPath, `${deadPid}\n${Date.now()}\n`, "utf8")
    const past = new Date(Date.now() - 350)
    utimesSync(lockPath, past, past)

    const started = Date.now()
    const { task } = store.createTask({ intent: "ask", title: "After crash", prompt: "Recover." })
    expect(Date.now() - started).toBeLessThan(1500)
    expect(task.title).toBe("After crash")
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

  it("re-queues a claimed pending PR agreement via resendAgreement and refuses tasks without one", () => {
    const { store } = makeStore()
    const { task } = store.createTask({ intent: "plan", delivery: "draft-pr", title: "Plan ice", notes: ["ice"], prompt: "Plan it." })
    store.completeTask(task.id, { summary: "Opened PR.", pr: 42 })
    expect(() => store.resendAgreement(task.id)).toThrow(/no pending PR agreement/i)

    store.agreeTask(task.id, "2026-02-12", "Ship it.")
    const claimed = store.claimTask(task.id, { agent: "dropped-bot" })
    expect(claimed.status).toBe("working")
    expect(claimed.agent).toBe("dropped-bot")

    const { task: resent, event } = store.resendAgreement(task.id)
    expect(resent.status).toBe("done")
    expect(resent.agent).toBeUndefined()
    expect(resent.agreementPending).toBe(true)
    expect(resent.agreedAt).toBe("2026-02-12")
    expect(event.name).toBe("task.agreed")
    expect(event.data["resend"]).toBe(true)
    expect(event.data["agreedOn"]).toBe("2026-02-12")

    // Another agent can now claim cleanly without force: true.
    const nextClaim = store.claimTask(task.id, { agent: "fresh-bot" })
    expect(nextClaim.status).toBe("working")
    expect(nextClaim.agent).toBe("fresh-bot")
  })

  it("fails fast instead of stalling 10s when the workbench directory is read-only", async () => {
    if (process.platform === "win32" || process.getuid?.() === 0) return
    const { chmodSync } = await import("node:fs")
    const { dir, store } = makeStore()
    chmodSync(dir, 0o555)
    try {
      const started = Date.now()
      expect(() => store.createTask({ intent: "ask", title: "Blocked", prompt: "Should fail fast." })).toThrow()
      expect(Date.now() - started).toBeLessThan(1000)

      // Heartbeat writes swallow errors and must also return promptly rather than stalling.
      const hbStart = Date.now()
      store.touchMcpClient(Date.now() + 10_000)
      expect(Date.now() - hbStart).toBeLessThan(1000)
    } finally {
      chmodSync(dir, 0o755)
    }
  })
})
