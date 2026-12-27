/**
 * Durable local workbench state kept inside `<git-common-dir>/mechanics/workbench.json`:
 * - Unified human-dispatched tasks (Draft notes / Plan / Build / Review PR / Discuss) linked to comments via `remarkIds`
 * - Live agent status updates, summaries, branches/PRs, and structured questions
 * - Monotonic append-only event log (for SEP-3415 MCP Events poll/push and `mechanics watch`)
 * - File-backed comments & draft agreements, MCP client activity heartbeat, and cross-process refresh signals
 *
 * Protected across processes (`mechanics serve`, `mechanics mcp`, `mechanics watch`) by an atomic lockfile (`wx`) and
 * atomic temp-file renames, and refuses to overwrite corrupted JSON.
 */
import { randomBytes } from "node:crypto"
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  watch,
  writeFileSync,
  writeSync,
  type FSWatcher,
} from "node:fs"
import { dirname, join } from "node:path"

export const TASK_INTENTS = ["draft", "plan", "build", "review", "ask"] as const
export type TaskIntent = (typeof TASK_INTENTS)[number]

export const TASK_DELIVERIES = ["direct", "draft-pr"] as const
export type TaskDelivery = (typeof TASK_DELIVERIES)[number]

export const TASK_STATUSES = ["queued", "working", "waiting_for_human", "done", "cancelled"] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

export const EVENT_NAMES = [
  "task.created",
  "question.answered",
  "task.agreed",
  "task.feedback",
  "mechanics.changed",
] as const
export type EventName = (typeof EVENT_NAMES)[number]

/** Draft notes and plans default to Draft PR (preserving review-before-agree); direct work stays selectable. */
export function defaultDeliveryFor(intent: TaskIntent): TaskDelivery {
  return intent === "draft" || intent === "plan" ? "draft-pr" : "direct"
}

/** Mechanic ids that agreeing to a task stamps locally with `agreed: YYYY-MM-DD` on disk. */
export function localStampTargets(task: {
  intent: TaskIntent
  delivery: TaskDelivery
  pr?: number
  changed?: string[]
}): string[] {
  if ((task.intent !== "draft" && task.intent !== "plan") || task.delivery !== "direct" || task.pr !== undefined) return []
  return [...new Set((task.changed ?? []).filter((id) => /^[a-z0-9][a-z0-9-]*$/i.test(id)))]
}

export type TaskItem = {
  note?: string
  name?: string
  pull?: number
  plan?: string
  ask?: string
  words: string
}

export type TaskQuestion = {
  id: string
  note?: string
  question: string
  options: string[]
  createdAt: string
  answer?: string
  answeredAt?: string
}

export type TaskUpdate = {
  at: string
  by: "human" | "agent"
  kind: "status" | "note" | "reply" | "question" | "answer" | "agreed"
  message: string
  changed?: string[]
  pull?: number
  branch?: string
}

export type WorkbenchTask = {
  id: string
  intent: TaskIntent
  delivery: TaskDelivery
  title: string
  notes: string[]
  pull?: number
  /** Browser comment/remark ids bundled into this task so they resolve when the task finishes or return to unsent if cancelled. */
  remarkIds?: string[]
  items: TaskItem[]
  prompt: string
  status: TaskStatus
  createdAt: string
  updatedAt: string
  agent?: string
  summary?: string
  branch?: string
  pr?: number
  changed?: string[]
  agreedAt?: string
  /** True when the owner agreed to a PR / draft-pr task and an agent still needs to record `Agreed: YYYY-MM-DD` on the PR. */
  agreementPending?: boolean
  questions: TaskQuestion[]
  updates: TaskUpdate[]
}

export type WorkbenchEvent = {
  seq: number
  eventId: string
  name: EventName
  timestamp: string
  data: Record<string, unknown>
}

export type WorkbenchData = {
  version: 1
  nextSeq: number
  tasks: WorkbenchTask[]
  events: WorkbenchEvent[]
  /** Browser comment/remark state persisted on disk in live mode (opaque JSON shape matching page/talk.ts Talk). */
  talk?: unknown
  /** Last ISO timestamp when an MCP client called a tool, read a resource, or subscribed/polled for events. */
  mcpLastSeenAt?: string
  /** Last ISO timestamp when an active SEP-3415 MCP Events subscriber checked for events. */
  mcpEventLastSeenAt?: string
  /** Cross-process refresh request timestamp (written by `mechanics mcp`'s `refresh_wall`, consumed by `mechanics serve`). */
  refreshRequestedAt?: string
  refreshFetch?: boolean
}

export class WorkbenchCorruptError extends Error {
  readonly file: string
  constructor(file: string, detail?: string) {
    super(`Workbench store is corrupted (${file}) and was not overwritten.${detail ? ` ${detail}` : ""} Fix or remove it to recover.`)
    this.name = "WorkbenchCorruptError"
    this.file = file
  }
}

const MAX_TASKS = 200
const MAX_EVENTS = 500
const LOCK_TIMEOUT_MS = 10_000
const STALE_LOCK_MS = 3_000
const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4))

const sleepSync = (ms: number) => {
  Atomics.wait(SLEEP_BUF, 0, 0, Math.max(1, Math.round(ms)))
}

function isPidDead(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ESRCH"
  }
}

const empty = (): WorkbenchData => ({ version: 1, nextSeq: 1, tasks: [], events: [] })
const idOf = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`

function parseDataStrict(raw: string, file: string): WorkbenchData {
  if (raw.trim() === "") return empty()
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    throw new WorkbenchCorruptError(file, (e as Error).message)
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new WorkbenchCorruptError(file, "Expected a JSON object.")
  }
  const o = parsed as Partial<WorkbenchData>
  return {
    version: 1,
    nextSeq: typeof o.nextSeq === "number" && Number.isInteger(o.nextSeq) && o.nextSeq > 0 ? o.nextSeq : 1,
    tasks: Array.isArray(o.tasks) ? o.tasks.slice(-MAX_TASKS) : [],
    events: Array.isArray(o.events) ? o.events.slice(-MAX_EVENTS) : [],
    ...(o.talk !== undefined ? { talk: o.talk } : {}),
    ...(typeof o.mcpLastSeenAt === "string" ? { mcpLastSeenAt: o.mcpLastSeenAt } : {}),
    ...(typeof o.mcpEventLastSeenAt === "string" ? { mcpEventLastSeenAt: o.mcpEventLastSeenAt } : {}),
    ...(typeof o.refreshRequestedAt === "string" ? { refreshRequestedAt: o.refreshRequestedAt } : {}),
    ...(typeof o.refreshFetch === "boolean" ? { refreshFetch: o.refreshFetch } : {}),
  }
}

export type CreateTaskInput = {
  intent: TaskIntent
  delivery?: TaskDelivery
  title: string
  notes?: string[]
  pull?: number
  remarkIds?: string[]
  items?: TaskItem[]
  prompt: string
}

export type QueryEventsOptions = {
  name?: EventName
  cursor?: string | null
  maxEvents?: number
  maxAgeMs?: number
  filter?: (ev: WorkbenchEvent) => boolean
  nowMs?: number
}

export type QueryEventsResult = {
  events: WorkbenchEvent[]
  cursor: string
  truncated: boolean
  hasMore: boolean
}

export class WorkbenchStore {
  readonly file: string
  private readonly lockFile: string
  private readonly listeners = new Set<() => void>()
  private lastTouchWriteMs = 0
  private lastTouchMemoryMs = 0
  private lastEventTouchWriteMs = 0
  private lastEventTouchMemoryMs = 0

  constructor(dir: string) {
    this.file = join(dir, "workbench.json")
    this.lockFile = `${this.file}.lock`
  }

  private withLock<T>(fn: () => T): T {
    mkdirSync(dirname(this.file), { recursive: true })
    const deadline = Date.now() + LOCK_TIMEOUT_MS
    let permRetryStart: number | undefined
    while (true) {
      let fd: number | undefined
      try {
        fd = openSync(this.lockFile, "wx")
        writeSync(fd, `${process.pid}\n${Date.now()}\n`)
        closeSync(fd)
        fd = undefined
        break
      } catch (e) {
        if (fd !== undefined) {
          try {
            closeSync(fd)
          } catch {
            // ignore
          }
        }
        const code = (e as NodeJS.ErrnoException).code
        // On Windows, opening a lockfile that another process just unlinked (pending delete) throws EPERM/EACCES/EBUSY.
        // Only retry EPERM/EACCES on Windows and cap consecutive retries at 500ms so a read-only .git fails fast.
        const retryablePerm =
          code === "EBUSY" || (process.platform === "win32" && (code === "EPERM" || code === "EACCES"))
        if (code !== "EEXIST" && !retryablePerm) throw e
        if (code === "EEXIST") {
          permRetryStart = undefined
          try {
            const st = statSync(this.lockFile)
            const age = Date.now() - st.mtimeMs
            let deadOwner = false
            // Avoid opening the lockfile during normal short contention (<250ms), which triggers delete-pending EPERM on Windows.
            if (age >= 250) {
              try {
                const raw = readFileSync(this.lockFile, "utf8")
                const ownerPid = Number(raw.split(/\r?\n/)[0]?.trim())
                deadOwner = ownerPid > 0 && ownerPid !== process.pid && isPidDead(ownerPid)
              } catch {
                // lock disappeared or unreadable
              }
            }
            if (deadOwner || age > STALE_LOCK_MS) {
              try {
                unlinkSync(this.lockFile)
              } catch {
                // another process may have removed it
              }
              continue
            }
          } catch {
            // lock vanished right now; retry immediately
            continue
          }
        } else {
          permRetryStart ??= Date.now()
          if (Date.now() - permRetryStart >= 500) throw e
        }
        if (Date.now() >= deadline) {
          throw new Error("Timed out waiting for workbench lock.")
        }
        sleepSync(4 + Math.floor(Math.random() * 8))
      }
    }
    try {
      return fn()
    } finally {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          unlinkSync(this.lockFile)
          break
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code
          if (code === "ENOENT") break
          if ((code === "EPERM" || code === "EACCES" || code === "EBUSY") && attempt < 2) {
            sleepSync(5 * (attempt + 1))
            continue
          }
          break
        }
      }
    }
  }

  read(): WorkbenchData {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!existsSync(this.file)) return empty()
      try {
        const raw = readFileSync(this.file, "utf8")
        return parseDataStrict(raw, this.file)
      } catch (e) {
        if (e instanceof WorkbenchCorruptError) throw e
        const code = (e as NodeJS.ErrnoException).code
        if (code === "ENOENT") return empty()
        if ((code === "EBUSY" || code === "EPERM" || code === "EACCES") && attempt < 3) {
          sleepSync(10 * (attempt + 1))
          continue
        }
        throw e
      }
    }
    return empty()
  }

  private writeUnlocked(data: WorkbenchData) {
    mkdirSync(dirname(this.file), { recursive: true })
    const json = JSON.stringify(data, null, 2)
    const tmp = `${this.file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`
    writeFileSync(tmp, json, "utf8")
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        renameSync(tmp, this.file)
        return
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        if ((code === "EPERM" || code === "EACCES" || code === "EBUSY") && attempt < 3) {
          sleepSync(10 * (attempt + 1))
          continue
        }
        break
      }
    }
    // On Windows, rename over an open file can occasionally fail; fall back to direct write and clean up tmp.
    try {
      unlinkSync(tmp)
    } catch {
      // ignore
    }
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        writeFileSync(this.file, json, "utf8")
        return
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        if ((code === "EPERM" || code === "EACCES" || code === "EBUSY") && attempt < 3) {
          sleepSync(10 * (attempt + 1))
          continue
        }
        throw e
      }
    }
  }

  private notifyListeners() {
    for (const fn of this.listeners) {
      try {
        fn()
      } catch {
        // ignore listener errors
      }
    }
  }

  private mutate<T>(fn: (data: WorkbenchData) => T): T {
    const out = this.withLock(() => {
      const data = this.read()
      const res = fn(data)
      if (data.tasks.length > MAX_TASKS) data.tasks = data.tasks.slice(-MAX_TASKS)
      if (data.events.length > MAX_EVENTS) data.events = data.events.slice(-MAX_EVENTS)
      this.writeUnlocked(data)
      return res
    })
    this.notifyListeners()
    return out
  }

  private pushEvent(data: WorkbenchData, name: EventName, evData: Record<string, unknown>, timestamp = new Date().toISOString()): WorkbenchEvent {
    const seq = data.nextSeq++
    const ev: WorkbenchEvent = { seq, eventId: `evt_${seq}_${randomBytes(3).toString("hex")}`, name, timestamp, data: evData }
    data.events.push(ev)
    return ev
  }

  /** Subscribe to in-process writes. For cross-process updates, use `watchFile`. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Watch the backing directory for updates written by another process (e.g. `mechanics serve` ↔ `mechanics mcp`). */
  watchFile(onChange: () => void): () => void {
    const dir = dirname(this.file)
    mkdirSync(dir, { recursive: true })
    let watcher: FSWatcher | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const sigOf = (): string | undefined => {
      try {
        const d = this.read()
        return `${d.nextSeq}|${d.refreshRequestedAt ?? ""}|${d.mcpLastSeenAt ?? ""}|${d.mcpEventLastSeenAt ?? ""}|${d.tasks.map((t) => `${t.id}:${t.updatedAt}`).join(",")}`
      } catch {
        return undefined
      }
    }
    let lastSig = sigOf() ?? ""
    const check = () => {
      const sig = sigOf()
      if (sig !== undefined && sig !== lastSig) {
        lastSig = sig
        onChange()
      }
    }
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(check, 40)
    }
    try {
      watcher = watch(dir, (_ev, filename) => {
        if (!filename || String(filename).startsWith("workbench.json")) schedule()
      })
      watcher.on("error", () => {})
    } catch {
      // Fallback polling below handles environments where fs.watch isn't supported.
    }
    const poll = setInterval(check, 500)
    poll.unref?.()
    const unsub = this.subscribe(check)
    return () => {
      unsub()
      clearTimeout(timer)
      clearInterval(poll)
      watcher?.close()
    }
  }

  // ── MCP client & event-subscriber heartbeats + cross-process refresh signal ──────────────────────────────────────
  touchMcpClient(nowMs = Date.now()) {
    this.lastTouchMemoryMs = nowMs
    // Throttle disk writes to at most once every 5s so frequent polls stay cheap.
    if (nowMs - this.lastTouchWriteMs < 5_000) return
    this.lastTouchWriteMs = nowMs
    try {
      this.mutate((data) => {
        data.mcpLastSeenAt = new Date(nowMs).toISOString()
      })
    } catch {
      // Never break an MCP read call if disk is busy or corrupted.
    }
  }

  hasActiveMcpClient(windowMs = 90_000, nowMs = Date.now()): boolean {
    if (this.lastTouchMemoryMs > 0 && nowMs - this.lastTouchMemoryMs <= windowMs) return true
    try {
      const ts = this.read().mcpLastSeenAt
      return ts !== undefined && nowMs - Date.parse(ts) <= windowMs
    } catch {
      return false
    }
  }

  touchEventSubscriber(nowMs = Date.now()) {
    this.lastEventTouchMemoryMs = nowMs
    if (nowMs - this.lastEventTouchWriteMs < 3_000) return
    this.lastEventTouchWriteMs = nowMs
    try {
      this.mutate((data) => {
        data.mcpEventLastSeenAt = new Date(nowMs).toISOString()
      })
    } catch {
      // Never break an event check if disk is busy or corrupted.
    }
  }

  hasActiveEventSubscriber(windowMs = 15_000, nowMs = Date.now()): boolean {
    if (this.lastEventTouchMemoryMs > 0 && nowMs - this.lastEventTouchMemoryMs <= windowMs) return true
    try {
      const ts = this.read().mcpEventLastSeenAt
      return ts !== undefined && nowMs - Date.parse(ts) <= windowMs
    } catch {
      return false
    }
  }

  requestRefresh(opts: { fetch?: boolean } = {}): { requestedAt: string; fetch: boolean } {
    return this.mutate((data) => {
      const requestedAt = new Date().toISOString()
      data.refreshRequestedAt = requestedAt
      data.refreshFetch = !!opts.fetch
      return { requestedAt, fetch: !!opts.fetch }
    })
  }

  getRefreshSignal(): { requestedAt?: string; fetch: boolean } {
    const d = this.read()
    return { ...(d.refreshRequestedAt !== undefined ? { requestedAt: d.refreshRequestedAt } : {}), fetch: !!d.refreshFetch }
  }

  // ── Talk persistence (live mode) ─────────────────────────────────────────────────────────────────────────────────
  getTalk(): unknown {
    return this.read().talk
  }

  setTalk(talk: unknown) {
    this.mutate((data) => {
      data.talk = talk
    })
  }

  /** Helper: un-mark `sent` on remarks in persisted `data.talk` when their task is cancelled. */
  private releaseRemarksOnCancel(data: WorkbenchData, remarkIds?: string[]) {
    if (!remarkIds?.length || !data.talk || typeof data.talk !== "object") return
    const talk = data.talk as { remarks?: { id?: string; sent?: string; answered?: number }[] }
    if (!Array.isArray(talk.remarks)) return
    const ids = new Set(remarkIds)
    for (const r of talk.remarks) {
      if (r && typeof r.id === "string" && ids.has(r.id)) {
        delete r.sent
        delete r.answered
      }
    }
  }

  // ── Tasks ────────────────────────────────────────────────────────────────────────────────────────────────────────
  listTasks(filter?: { status?: TaskStatus[]; intent?: TaskIntent; note?: string }): WorkbenchTask[] {
    let tasks = this.read().tasks
    if (filter?.status?.length) tasks = tasks.filter((t) => filter.status!.includes(t.status))
    if (filter?.intent) tasks = tasks.filter((t) => t.intent === filter.intent)
    if (filter?.note) tasks = tasks.filter((t) => t.notes.includes(filter.note!))
    return [...tasks].reverse()
  }

  getTask(id: string): WorkbenchTask | undefined {
    return this.read().tasks.find((t) => t.id === id)
  }

  createTask(input: CreateTaskInput): { task: WorkbenchTask; event: WorkbenchEvent } {
    const title = input.title.trim()
    const prompt = input.prompt.trim()
    if (!title) throw new Error("Task title is required.")
    if (!prompt) throw new Error("Task prompt is required.")
    const now = new Date().toISOString()
    const notes = [...new Set((input.notes ?? []).filter(Boolean))]
    const remarkIds = [...new Set((input.remarkIds ?? []).filter(Boolean))]
    const delivery = input.delivery ?? defaultDeliveryFor(input.intent)
    return this.mutate((data) => {
      const task: WorkbenchTask = {
        id: idOf("tsk"),
        intent: input.intent,
        delivery,
        title,
        notes,
        ...(input.pull !== undefined ? { pull: input.pull } : {}),
        ...(remarkIds.length > 0 ? { remarkIds } : {}),
        items: input.items ?? [],
        prompt,
        status: "queued",
        createdAt: now,
        updatedAt: now,
        questions: [],
        updates: [{ at: now, by: "human", kind: "status", message: `Created (${input.intent}, ${delivery}).` }],
      }
      data.tasks.push(task)
      const event = this.pushEvent(
        data,
        "task.created",
        {
          taskId: task.id,
          intent: task.intent,
          delivery: task.delivery,
          title: task.title,
          notes: task.notes,
          ...(task.pull !== undefined ? { pull: task.pull } : {}),
          itemCount: task.items.length,
        },
        now,
      )
      return { task, event }
    })
  }

  claimTask(id: string, input: { agent?: string; branch?: string; message?: string; force?: boolean } = {}): WorkbenchTask {
    return this.mutate((data) => {
      const task = data.tasks.find((t) => t.id === id)
      if (!task) throw new Error(`Task "${id}" not found.`)
      if (task.status === "cancelled") {
        throw new Error(`Cannot claim task "${id}" because it is already cancelled.`)
      }
      if (task.status === "done" && !task.agreementPending) {
        throw new Error(`Cannot claim task "${id}" because it is already done.`)
      }
      const nextAgent = input.agent?.trim() || undefined
      if (task.status === "working" && !input.force) {
        const sameAgent = nextAgent !== undefined && task.agent !== undefined && task.agent === nextAgent
        if (!sameAgent) {
          throw new Error(
            `Task "${id}" is already claimed${task.agent ? ` by ${task.agent}` : ""}. Pass force: true to take it over.`,
          )
        }
      }
      const now = new Date().toISOString()
      task.status = "working"
      task.updatedAt = now
      if (nextAgent !== undefined) task.agent = nextAgent
      if (input.branch !== undefined) task.branch = input.branch
      task.updates.push({
        at: now,
        by: "agent",
        kind: "status",
        message: input.message?.trim() || `Claimed by ${nextAgent ?? task.agent ?? "agent"}.`,
        ...(input.branch !== undefined ? { branch: input.branch } : {}),
      })
      return task
    })
  }

  updateTask(
    id: string,
    input: { status?: TaskStatus; message?: string; summary?: string; branch?: string; pr?: number; changed?: string[]; agent?: string },
  ): WorkbenchTask {
    return this.mutate((data) => {
      const task = data.tasks.find((t) => t.id === id)
      if (!task) throw new Error(`Task "${id}" not found.`)
      if (task.status === "cancelled") {
        throw new Error(`Cannot update cancelled task "${id}".`)
      }
      const now = new Date().toISOString()
      if (input.status !== undefined) {
        task.status = input.status
        if (input.status === "done") delete task.agreementPending
      }
      if (input.summary !== undefined) task.summary = input.summary
      if (input.branch !== undefined) task.branch = input.branch
      if (input.pr !== undefined) task.pr = input.pr
      if (input.agent !== undefined) task.agent = input.agent
      if (input.changed !== undefined) task.changed = [...new Set([...(task.changed ?? []), ...input.changed])]
      task.updatedAt = now
      if (input.message?.trim()) {
        task.updates.push({
          at: now,
          by: "agent",
          kind: input.status === "done" ? "reply" : "note",
          message: input.message.trim(),
          ...(input.changed !== undefined ? { changed: input.changed } : {}),
          ...(input.pr !== undefined ? { pull: input.pr } : {}),
          ...(input.branch !== undefined ? { branch: input.branch } : {}),
        })
      }
      return task
    })
  }

  askQuestion(id: string, input: { question: string; options?: string[]; note?: string; agent?: string }): { task: WorkbenchTask; question: TaskQuestion } {
    return this.mutate((data) => {
      const task = data.tasks.find((t) => t.id === id)
      if (!task) throw new Error(`Task "${id}" not found.`)
      if (task.status === "cancelled") throw new Error(`Cannot ask a question on cancelled task "${id}".`)
      const now = new Date().toISOString()
      const q: TaskQuestion = {
        id: idOf("q"),
        ...(input.note !== undefined ? { note: input.note } : {}),
        question: input.question.trim(),
        options: (input.options ?? []).map((o) => o.trim()).filter(Boolean),
        createdAt: now,
      }
      if (!q.question) throw new Error("Question text is required.")
      task.questions.push(q)
      task.status = "waiting_for_human"
      task.updatedAt = now
      if (input.agent !== undefined) task.agent = input.agent
      task.updates.push({ at: now, by: "agent", kind: "question", message: q.question })
      return { task, question: q }
    })
  }

  answerQuestion(taskId: string, questionId: string, answer: string): { task: WorkbenchTask; question: TaskQuestion; event: WorkbenchEvent } {
    return this.mutate((data) => {
      const task = data.tasks.find((t) => t.id === taskId)
      if (!task) throw new Error(`Task "${taskId}" not found.`)
      const q = task.questions.find((o) => o.id === questionId)
      if (!q) throw new Error(`Question "${questionId}" not found on task "${taskId}".`)
      const clean = answer.trim()
      if (!clean) throw new Error("Answer is required.")
      const now = new Date().toISOString()
      q.answer = clean
      q.answeredAt = now
      const hasMoreOpen = task.questions.some((o) => o.answer === undefined)
      if (!hasMoreOpen && task.status === "waiting_for_human") task.status = "queued"
      task.updatedAt = now
      task.updates.push({ at: now, by: "human", kind: "answer", message: `${q.question} → ${clean}` })
      const event = this.pushEvent(
        data,
        "question.answered",
        {
          taskId: task.id,
          questionId: q.id,
          question: q.question,
          answer: clean,
          ...(q.note !== undefined ? { note: q.note } : {}),
          remainingQuestions: task.questions.filter((o) => o.answer === undefined).length,
        },
        now,
      )
      return { task, question: q, event }
    })
  }

  addFeedback(taskId: string, message: string, options: { reopen?: boolean; cancel?: boolean } = {}): { task: WorkbenchTask; event: WorkbenchEvent } {
    return this.mutate((data) => {
      const task = data.tasks.find((t) => t.id === taskId)
      if (!task) throw new Error(`Task "${taskId}" not found.`)
      const clean = message.trim()
      if (!clean && !options.cancel) throw new Error("Message is required.")
      const now = new Date().toISOString()
      if (options.cancel) {
        task.status = "cancelled"
        delete task.agreementPending
        this.releaseRemarksOnCancel(data, task.remarkIds)
      } else if (options.reopen || task.status === "done" || task.status === "waiting_for_human") {
        task.status = "queued"
      }
      task.updatedAt = now
      task.updates.push({ at: now, by: "human", kind: "note", message: clean || "Cancelled." })
      const event = this.pushEvent(
        data,
        "task.feedback",
        {
          taskId: task.id,
          intent: task.intent,
          status: task.status,
          cancelled: !!options.cancel,
          message: clean || "Cancelled.",
          notes: task.notes,
        },
        now,
      )
      return { task, event }
    })
  }

  agreeTask(taskId: string, on: string, message?: string): { task: WorkbenchTask; event: WorkbenchEvent } {
    return this.mutate((data) => {
      const task = data.tasks.find((t) => t.id === taskId)
      if (!task) throw Object.assign(new Error(`Task "${taskId}" not found.`), { status: 404 })
      if (task.status !== "done") {
        throw Object.assign(
          new Error(
            task.status === "cancelled"
              ? `Cannot agree to cancelled task "${taskId}".`
              : `Cannot agree to task "${taskId}" while it is ${task.status}; wait until it is done.`,
          ),
          { status: 409 },
        )
      }
      const now = new Date().toISOString()
      task.agreedAt = on
      const needsPrStamp =
        (task.intent === "draft" || task.intent === "plan" || task.intent === "build") &&
        (task.pr !== undefined || task.delivery === "draft-pr")
      if (needsPrStamp) task.agreementPending = true
      task.updatedAt = now
      task.updates.push({ at: now, by: "human", kind: "agreed", message: message?.trim() || `Agreed on ${on}.` })
      const event = this.pushEvent(
        data,
        "task.agreed",
        {
          taskId: task.id,
          intent: task.intent,
          agreedOn: on,
          notes: task.notes,
          ...(task.pr !== undefined ? { pr: task.pr } : {}),
          ...(task.branch !== undefined ? { branch: task.branch } : {}),
          ...(message?.trim() ? { message: message.trim() } : {}),
        },
        now,
      )
      return { task, event }
    })
  }

  resendAgreement(taskId: string): { task: WorkbenchTask; event: WorkbenchEvent } {
    return this.mutate((data) => {
      const task = data.tasks.find((t) => t.id === taskId)
      if (!task) throw Object.assign(new Error(`Task "${taskId}" not found.`), { status: 404 })
      if (!task.agreementPending || !task.agreedAt || task.status === "cancelled") {
        throw Object.assign(new Error(`Task "${taskId}" has no pending PR agreement to send again.`), { status: 409 })
      }
      const now = new Date().toISOString()
      task.status = "done"
      delete task.agent
      task.updatedAt = now
      task.updates.push({ at: now, by: "human", kind: "status", message: `Agreement (${task.agreedAt}) sent again for agent pickup.` })
      const event = this.pushEvent(
        data,
        "task.agreed",
        {
          taskId: task.id,
          intent: task.intent,
          agreedOn: task.agreedAt,
          resend: true,
          notes: task.notes,
          ...(task.pr !== undefined ? { pr: task.pr } : {}),
          ...(task.branch !== undefined ? { branch: task.branch } : {}),
        },
        now,
      )
      return { task, event }
    })
  }

  completeTask(
    id: string,
    input: { summary: string; changed?: string[]; pr?: number; branch?: string; agent?: string },
  ): WorkbenchTask {
    return this.updateTask(id, {
      status: "done",
      summary: input.summary,
      message: input.summary,
      ...(input.changed !== undefined ? { changed: input.changed } : {}),
      ...(input.pr !== undefined ? { pr: input.pr } : {}),
      ...(input.branch !== undefined ? { branch: input.branch } : {}),
      ...(input.agent !== undefined ? { agent: input.agent } : {}),
    })
  }

  recordMechanicsChanged(kind: "roadmap" | "agreed" | "idea" | "files", detail: Record<string, unknown>): WorkbenchEvent {
    return this.mutate((data) => this.pushEvent(data, "mechanics.changed", { kind, ...detail }))
  }

  /**
   * Cursor-based event log reader designed for SEP-3415 `check(ctx, args, cursor)` and `mechanics watch`.
   * Passing `cursor: null` starts from the latest sequence (returns no events and the current watermark cursor).
   */
  queryEvents(opts: QueryEventsOptions = {}): QueryEventsResult {
    const data = this.read()
    const head = data.nextSeq - 1
    if (opts.cursor === null || opts.cursor === undefined) {
      return { events: [], cursor: String(head), truncated: false, hasMore: false }
    }
    const parsed = Number(opts.cursor)
    if (!Number.isInteger(parsed) || parsed < 0) {
      return { events: [], cursor: String(head), truncated: true, hasMore: false }
    }
    const oldest = data.events[0]?.seq
    const truncated = oldest !== undefined && parsed < oldest - 1
    const cutoff = opts.maxAgeMs !== undefined ? (opts.nowMs ?? Date.now()) - opts.maxAgeMs : undefined
    const matched = data.events.filter((ev) => {
      if (ev.seq <= parsed) return false
      if (opts.name !== undefined && ev.name !== opts.name) return false
      if (cutoff !== undefined && Date.parse(ev.timestamp) < cutoff) return false
      if (opts.filter && !opts.filter(ev)) return false
      return true
    })
    const limit = opts.maxEvents !== undefined && opts.maxEvents > 0 ? opts.maxEvents : 100
    const page = matched.slice(0, limit)
    const hasMore = matched.length > page.length
    const nextCursor = hasMore ? String(page[page.length - 1]!.seq) : String(head)
    return { events: page, cursor: nextCursor, truncated, hasMore }
  }
}
