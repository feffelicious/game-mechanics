/**
 * Durable local workbench state kept inside `<git-common-dir>/mechanics/workbench.json`:
 * - Human-dispatched tasks (Draft notes / Plan / Build / Review PR)
 * - Live agent status updates, summaries, branches/PRs, and structured questions
 * - Monotonic append-only event log (for SEP-3415 MCP Events poll/push and `mechanics watch`)
 * - File-backed scratch comments & draft agreements (replacing browser-only localStorage in live mode)
 *
 * Designed to be safely shared across processes (`mechanics serve`, `mechanics mcp`, `mechanics watch`) via atomic writes
 * and reload-before-mutate semantics.
 */
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, watch, writeFileSync, type FSWatcher } from "node:fs"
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
}

const MAX_TASKS = 200
const MAX_EVENTS = 500

const empty = (): WorkbenchData => ({ version: 1, nextSeq: 1, tasks: [], events: [] })
const idOf = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`

function parseData(raw: string | null): WorkbenchData {
  if (!raw) return empty()
  try {
    const o = JSON.parse(raw) as Partial<WorkbenchData>
    if (!o || typeof o !== "object") return empty()
    return {
      version: 1,
      nextSeq: typeof o.nextSeq === "number" && Number.isInteger(o.nextSeq) && o.nextSeq > 0 ? o.nextSeq : 1,
      tasks: Array.isArray(o.tasks) ? o.tasks.slice(-MAX_TASKS) : [],
      events: Array.isArray(o.events) ? o.events.slice(-MAX_EVENTS) : [],
      ...(o.talk !== undefined ? { talk: o.talk } : {}),
    }
  } catch {
    return empty()
  }
}

export type CreateTaskInput = {
  intent: TaskIntent
  delivery?: TaskDelivery
  title: string
  notes?: string[]
  pull?: number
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
  private readonly listeners = new Set<() => void>()

  constructor(dir: string) {
    this.file = join(dir, "workbench.json")
  }

  read(): WorkbenchData {
    if (!existsSync(this.file)) return empty()
    try {
      return parseData(readFileSync(this.file, "utf8"))
    } catch {
      return empty()
    }
  }

  private write(data: WorkbenchData) {
    mkdirSync(dirname(this.file), { recursive: true })
    const json = JSON.stringify(data, null, 2)
    const tmp = `${this.file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`
    try {
      writeFileSync(tmp, json, "utf8")
      renameSync(tmp, this.file)
    } catch {
      // On Windows, rename over an open file can occasionally fail; fall back to direct write and clean up tmp.
      try {
        unlinkSync(tmp)
      } catch {
        // ignore
      }
      writeFileSync(this.file, json, "utf8")
    }
    for (const fn of this.listeners) {
      try {
        fn()
      } catch {
        // ignore listener errors
      }
    }
  }

  private mutate<T>(fn: (data: WorkbenchData) => T): T {
    const data = this.read()
    const out = fn(data)
    if (data.tasks.length > MAX_TASKS) data.tasks = data.tasks.slice(-MAX_TASKS)
    if (data.events.length > MAX_EVENTS) data.events = data.events.slice(-MAX_EVENTS)
    this.write(data)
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
    let lastSeq = this.read().nextSeq
    let lastUpdated = this.read().tasks.map((t) => `${t.id}:${t.updatedAt}`).join(",")
    const check = () => {
      const d = this.read()
      const sig = d.tasks.map((t) => `${t.id}:${t.updatedAt}`).join(",")
      if (d.nextSeq !== lastSeq || sig !== lastUpdated) {
        lastSeq = d.nextSeq
        lastUpdated = sig
        onChange()
      }
    }
    const trigger = () => {
      clearTimeout(timer)
      timer = setTimeout(check, 40)
    }
    try {
      watcher = watch(dir, (_ev, name) => {
        if (!name || String(name).includes("workbench.json")) trigger()
      })
      watcher.on("error", () => {})
    } catch {
      // Fall back to polling timer below.
    }
    // Lightweight safety poll in case fs.watch drops rename events on some platforms.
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

  getTalk(): unknown {
    return this.read().talk
  }

  setTalk(talk: unknown): void {
    this.mutate((data) => {
      data.talk = talk
    })
  }

  listTasks(filter?: { status?: TaskStatus[]; intent?: TaskIntent; note?: string }): WorkbenchTask[] {
    let all = this.read().tasks
    if (filter?.status?.length) all = all.filter((t) => filter.status!.includes(t.status))
    if (filter?.intent) all = all.filter((t) => t.intent === filter.intent)
    if (filter?.note) all = all.filter((t) => t.notes.includes(filter.note!) || t.items.some((i) => i.note === filter.note))
    return [...all].reverse()
  }

  getTask(id: string): WorkbenchTask | undefined {
    return this.read().tasks.find((t) => t.id === id)
  }

  createTask(input: CreateTaskInput): { task: WorkbenchTask; event: WorkbenchEvent } {
    return this.mutate((data) => {
      const now = new Date().toISOString()
      const notes = [...new Set([...(input.notes ?? []), ...(input.items ?? []).flatMap((i) => (i.note ? [i.note] : []))])].filter(Boolean)
      const task: WorkbenchTask = {
        id: idOf("task"),
        intent: input.intent,
        delivery: input.delivery ?? "direct",
        title: input.title.trim() || `${input.intent} task`,
        notes,
        ...(input.pull !== undefined ? { pull: input.pull } : {}),
        items: input.items ?? [],
        prompt: input.prompt,
        status: "queued",
        createdAt: now,
        updatedAt: now,
        questions: [],
        updates: [{ at: now, by: "human", kind: "status", message: `Created (${input.intent}, ${input.delivery ?? "direct"}).` }],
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
          prompt: task.prompt,
        },
        now,
      )
      return { task, event }
    })
  }

  claimTask(id: string, input: { agent?: string; branch?: string; message?: string } = {}): WorkbenchTask {
    return this.mutate((data) => {
      const task = data.tasks.find((t) => t.id === id)
      if (!task) throw new Error(`Task "${id}" not found.`)
      const now = new Date().toISOString()
      task.status = "working"
      task.updatedAt = now
      if (input.agent !== undefined) task.agent = input.agent
      if (input.branch !== undefined) task.branch = input.branch
      task.updates.push({
        at: now,
        by: "agent",
        kind: "status",
        message: input.message?.trim() || "Started working on this task.",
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
      const now = new Date().toISOString()
      if (input.status !== undefined) task.status = input.status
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
      if (options.cancel) task.status = "cancelled"
      else if (options.reopen || task.status === "done" || task.status === "waiting_for_human") task.status = "queued"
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
      if (!task) throw new Error(`Task "${taskId}" not found.`)
      const now = new Date().toISOString()
      task.agreedAt = on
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
