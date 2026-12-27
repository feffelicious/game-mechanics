/**
 * Dual-era MCP server (2026-07-28 stateless + 2025-11-25 legacy) with the official SEP-3415 Events extension
 * (`io.modelcontextprotocol/events`) backed by `WorkbenchStore`. Works identically over Streamable HTTP (`mechanics serve`)
 * and stdio (`mechanics mcp`), and knows nothing about any specific game.
 */
import { existsSync, readFileSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { McpServer, ResourceTemplate, type McpServerFactory } from "@modelcontextprotocol/server"
import { EventsExtension, type EventsOptions } from "@modelcontextprotocol/server/ext/events"
import * as z from "zod/v4"
import { onDisk } from "../files.ts"
import { CONFIG, loadAndCheck } from "../load.ts"
import { roadmapOf } from "../overview/describe.ts"
import { unowned } from "../since.ts"
import { STATES } from "../types.ts"
import { TASK_DELIVERIES, TASK_INTENTS, TASK_STATUSES, type WorkbenchEvent, type WorkbenchStore } from "../workbench/store.ts"

export const SERVER_VERSION = "1.8.0"

export type MechanicsMcpContext = {
  root: string
  folder: string
  store: WorkbenchStore
  /** Optional callback to ask a live `mechanics serve` instance to refresh git/PRs and push SSE updates. */
  onRefresh?: (opts?: { fetch?: boolean }) => Promise<void> | void
  /** Optional overrides for `EventsExtension` timing (useful in tests). */
  eventsOptions?: Partial<EventsOptions>
}

const textResult = (data: unknown, summary?: string) => ({
  content: [{ type: "text" as const, text: summary ? `${summary}\n\n${JSON.stringify(data, null, 2)}` : JSON.stringify(data, null, 2) }],
})

const errResult = (message: string) => ({
  isError: true as const,
  content: [{ type: "text" as const, text: message }],
})

const INSTRUCTIONS = [
  "You are connected to a game-mechanics workbench.",
  "Start with the `work_on_next_task` prompt or `list_tasks` and `get_task` to read tasks sent by the owner from the map UI.",
  "Use `get_overview`, `get_mechanic`, `get_plan`, `get_roadmap`, and `check_mechanics` to inspect live mechanics, plans, dependencies, known gaps, and check contradictions.",
  "Call `claim_task` when starting work, `update_task` for progress updates, `ask_question` when you need a decision from the owner (they answer directly in the browser UI), and `complete_task` when finished.",
  "As an optional live-wakeup bonus, if your harness supports MCP Events (`io.modelcontextprotocol/events`), subscribe to `task.created`, `question.answered`, `task.agreed`, `task.feedback`, and `mechanics.changed`.",
  "Never reorder the roadmap unasked, and always run `check_mechanics` after editing mechanics files.",
].join(" ")

const stderrLogger = {
  debug: () => {},
  info: () => {},
  warn: (msg: string, ...args: unknown[]) => process.stderr.write(`[mechanics-mcp] ${msg}${args.length ? ` ${args.map(String).join(" ")}` : ""}\n`),
  error: (msg: string, ...args: unknown[]) => process.stderr.write(`[mechanics-mcp] ${msg}${args.length ? ` ${args.map(String).join(" ")}` : ""}\n`),
}

function loadDisk(root: string, folder: string) {
  const files = onDisk(root)
  if (!files.exists(`${folder}/${CONFIG}`)) {
    throw new Error(`There is no ${folder}/${CONFIG} in ${root}.`)
  }
  return { files, ...loadAndCheck(files, folder) }
}

/** Build the shared SEP-3415 `EventsExtension` backed by `WorkbenchStore`'s durable event log. */
export function createMechanicsEvents(store: WorkbenchStore, options: Partial<EventsOptions> = {}): EventsExtension {
  const events = new EventsExtension({
    checkIntervalMs: 400,
    defaultNextPollMs: 1500,
    heartbeatMs: 15_000,
    onerror: (e) => stderrLogger.warn("events:", e.message),
    ...options,
  })

  const checkOf = <P extends Record<string, unknown>, A extends Record<string, unknown>>(
    name: WorkbenchEvent["name"],
    match: (ev: WorkbenchEvent, args: A) => boolean,
  ) =>
    (ctx: { maxEvents?: number; maxAgeMs?: number }, args: A, cursor: string | null) => {
      store.touchMcpClient()
      store.touchEventSubscriber()
      const res = store.queryEvents({
        name,
        cursor,
        ...(ctx.maxEvents !== undefined ? { maxEvents: ctx.maxEvents } : {}),
        ...(ctx.maxAgeMs !== undefined ? { maxAgeMs: ctx.maxAgeMs } : {}),
        filter: (ev) => match(ev, args),
      })
      return {
        events: res.events.map((ev) => ({ eventId: ev.eventId, timestamp: ev.timestamp, data: ev.data as P })),
        cursor: res.cursor,
        truncated: res.truncated,
        hasMore: res.hasMore,
      }
    }

  const taskCreatedPayload = z.object({
    taskId: z.string(),
    intent: z.enum(TASK_INTENTS),
    delivery: z.enum(TASK_DELIVERIES),
    title: z.string(),
    notes: z.array(z.string()),
    pull: z.number().optional(),
    itemCount: z.number(),
  })
  const taskCreatedInput = z.object({
    intent: z.enum(TASK_INTENTS).optional().describe("Only receive tasks with this intent."),
    delivery: z.enum(TASK_DELIVERIES).optional().describe("Only receive tasks with this delivery mode."),
    note: z.string().optional().describe("Only receive tasks that reference this mechanic id."),
  })
  events.registerEvent("task.created", {
    description: "Fires when the owner dispatches a new task (draft, plan, build, review, or ask) from the mechanics wall.",
    inputSchema: taskCreatedInput,
    payloadSchema: taskCreatedPayload,
    check: checkOf<z.infer<typeof taskCreatedPayload>, z.infer<typeof taskCreatedInput>>("task.created", (ev, args) => {
      if (args.intent !== undefined && ev.data["intent"] !== args.intent) return false
      if (args.delivery !== undefined && ev.data["delivery"] !== args.delivery) return false
      if (args.note !== undefined && (!Array.isArray(ev.data["notes"]) || !(ev.data["notes"] as string[]).includes(args.note))) return false
      return true
    }),
  })

  const questionAnsweredPayload = z.object({
    taskId: z.string(),
    questionId: z.string(),
    question: z.string(),
    answer: z.string(),
    note: z.string().optional(),
    remainingQuestions: z.number(),
  })
  const questionAnsweredInput = z.object({
    taskId: z.string().optional().describe("Only receive answers for this task id."),
    note: z.string().optional().describe("Only receive answers tied to this mechanic id."),
  })
  events.registerEvent("question.answered", {
    description: "Fires when the owner answers an agent's question on a workbench task.",
    inputSchema: questionAnsweredInput,
    payloadSchema: questionAnsweredPayload,
    check: checkOf<z.infer<typeof questionAnsweredPayload>, z.infer<typeof questionAnsweredInput>>("question.answered", (ev, args) => {
      if (args.taskId !== undefined && ev.data["taskId"] !== args.taskId) return false
      if (args.note !== undefined && ev.data["note"] !== args.note) return false
      return true
    }),
  })

  const taskAgreedPayload = z.object({
    taskId: z.string(),
    intent: z.enum(TASK_INTENTS),
    agreedOn: z.string(),
    notes: z.array(z.string()),
    pr: z.number().optional(),
    branch: z.string().optional(),
    message: z.string().optional(),
  })
  const taskAgreedInput = z.object({
    taskId: z.string().optional().describe("Only receive agreement for this task id."),
    intent: z.enum(TASK_INTENTS).optional().describe("Only receive agreement for tasks of this intent."),
  })
  events.registerEvent("task.agreed", {
    description: "Fires when the owner marks a task or draft as agreed in the mechanics wall.",
    inputSchema: taskAgreedInput,
    payloadSchema: taskAgreedPayload,
    check: checkOf<z.infer<typeof taskAgreedPayload>, z.infer<typeof taskAgreedInput>>("task.agreed", (ev, args) => {
      if (args.taskId !== undefined && ev.data["taskId"] !== args.taskId) return false
      if (args.intent !== undefined && ev.data["intent"] !== args.intent) return false
      return true
    }),
  })

  const taskFeedbackPayload = z.object({
    taskId: z.string(),
    intent: z.enum(TASK_INTENTS),
    status: z.enum(TASK_STATUSES),
    cancelled: z.boolean(),
    message: z.string(),
    notes: z.array(z.string()),
  })
  const taskFeedbackInput = z.object({
    taskId: z.string().optional().describe("Only receive feedback for this task id."),
  })
  events.registerEvent("task.feedback", {
    description: "Fires when the owner sends follow-up feedback on an existing task or cancels it.",
    inputSchema: taskFeedbackInput,
    payloadSchema: taskFeedbackPayload,
    check: checkOf<z.infer<typeof taskFeedbackPayload>, z.infer<typeof taskFeedbackInput>>(
      "task.feedback",
      (ev, args) => args.taskId === undefined || ev.data["taskId"] === args.taskId,
    ),
  })

  const mechanicsChangedPayload = z.object({
    kind: z.enum(["roadmap", "agreed", "idea", "files"]),
    file: z.string().optional(),
    files: z.array(z.string()).optional(),
    note: z.string().optional(),
    agreed: z.string().nullable().optional(),
  })
  const mechanicsChangedInput = z.object({
    kind: z.enum(["roadmap", "agreed", "idea", "files"]).optional().describe("Only receive changes of this kind."),
    note: z.string().optional().describe("Only receive changes touching this mechanic id."),
  })
  events.registerEvent("mechanics.changed", {
    description: "Fires when the owner edits the roadmap, agreed dates, or idea stubs from the wall, or mechanics/plans files change on disk.",
    inputSchema: mechanicsChangedInput,
    payloadSchema: mechanicsChangedPayload,
    check: checkOf<z.infer<typeof mechanicsChangedPayload>, z.infer<typeof mechanicsChangedInput>>("mechanics.changed", (ev, args) => {
      if (args.kind !== undefined && ev.data["kind"] !== args.kind) return false
      if (args.note !== undefined && ev.data["note"] !== args.note) return false
      return true
    }),
  })

  return events
}

/**
 * Create a reusable `McpServerFactory` and its shared `EventsExtension`. The factory produces fresh `McpServer` instances
 * per HTTP request (`createMcpHandler`) or per stdio connection (`serveStdio`), serving both MCP 2026-07-28 and 2025-11-25.
 */
export function createMechanicsMcp(ctx: MechanicsMcpContext): { factory: McpServerFactory; events: EventsExtension } {
  const { root, folder, store, onRefresh } = ctx
  const events = createMechanicsEvents(store, ctx.eventsOptions)

  const factory: McpServerFactory = () => {
    const server = new McpServer(
      { name: "game-mechanics", version: SERVER_VERSION },
      {
        instructions: INSTRUCTIONS,
        extensions: [events],
        logger: stderrLogger,
        cacheHints: {
          "server/discover": { ttlMs: 60_000, cacheScope: "private" },
          "tools/list": { ttlMs: 60_000, cacheScope: "private" },
          "prompts/list": { ttlMs: 60_000, cacheScope: "private" },
        },
      },
    )

    // ── Read tools ───────────────────────────────────────────────────────────────────────────────────────────────────
    server.registerTool(
      "get_overview",
      {
        title: "Get mechanics overview",
        description: "List every mechanic with its area, state, dependencies, agreed date, roadmap order, check problems, and active workbench tasks.",
        inputSchema: z.object({
          state: z.enum(STATES).optional().describe("Filter mechanics to one state."),
          area: z.string().optional().describe("Filter mechanics to one area key."),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ state, area }) => {
        store.touchMcpClient()
        try {
          const loaded = loadDisk(root, folder)
          const ids = new Set(loaded.mechanics.map((m) => m.id))
          const road = loaded.roadmap !== undefined ? roadmapOf(loaded.roadmap, folder, ids) : { rows: [], todo: [] }
          const filtered = loaded.mechanics.filter((m) => (!state || m.state === state) && (!area || m.area === area))
          const counts = Object.fromEntries(STATES.map((s) => [s, loaded.mechanics.filter((m) => m.state === s).length]))
          const activeTasks = store
            .listTasks({ status: ["queued", "working", "waiting_for_human"] })
            .map((t) => ({ id: t.id, intent: t.intent, status: t.status, title: t.title, notes: t.notes, openQuestions: t.questions.filter((q) => !q.answer).length }))
          return textResult({
            title: loaded.config.title,
            folder,
            ...(loaded.config.plans ? { plansFolder: loaded.config.plans.folder } : {}),
            areas: loaded.config.areas,
            counts,
            mechanics: filtered.map((m) => ({
              id: m.id,
              name: m.name,
              area: m.area,
              state: m.state,
              ...(m.agreed ? { agreed: m.agreed } : {}),
              depends_on: m.depends_on,
              plans: m.plans,
            })),
            roadmap: road.rows,
            problems: loaded.problems,
            activeTasks,
          })
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    server.registerTool(
      "get_mechanic",
      {
        title: "Get one mechanic",
        description: "Read a mechanic's full file, its dependencies (with their states), what relies on it, its linked plans, and related workbench tasks.",
        inputSchema: z.object({
          id: z.string().describe("Mechanic id (file name without .md)."),
          include_plans: z.boolean().optional().default(true).describe("Include full text of linked plan files."),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ id, include_plans }) => {
        store.touchMcpClient()
        try {
          const loaded = loadDisk(root, folder)
          const m = loaded.mechanics.find((o) => o.id === id)
          if (!m) return errResult(`Mechanic "${id}" not found.`)
          const byId = new Map(loaded.mechanics.map((o) => [o.id, o]))
          const reliedOnBy = loaded.mechanics.filter((o) => o.depends_on.includes(id)).map((o) => ({ id: o.id, name: o.name, state: o.state }))
          const planFolder = loaded.config.plans?.folder
          const plans = m.plans.map((p) => ({
            file: planFolder ? `${planFolder}/${p}` : p,
            ...(include_plans && p in loaded.plans ? { content: loaded.plans[p] } : {}),
          }))
          const tasks = store.listTasks({ note: id }).slice(0, 10)
          return textResult({
            ...m,
            file: `${folder}/${m.id}.md`,
            dependencies: m.depends_on.map((d) => ({ id: d, name: byId.get(d)?.name, state: byId.get(d)?.state })),
            relied_on_by: reliedOnBy,
            plans,
            tasks: tasks.map((t) => ({ id: t.id, intent: t.intent, status: t.status, title: t.title, updatedAt: t.updatedAt })),
          })
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    server.registerTool(
      "get_plan",
      {
        title: "Read a plan file",
        description: "Read the markdown contents of a plan file and see which mechanics reference it.",
        inputSchema: z.object({
          plan: z.string().describe("Plan filename (e.g. '1-climb.md') or repo-relative path."),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ plan }) => {
        store.touchMcpClient()
        try {
          const loaded = loadDisk(root, folder)
          const planFolder = loaded.config.plans?.folder
          const base = plan.includes("/") ? plan.slice(plan.lastIndexOf("/") + 1) : plan
          const content = loaded.plans[base]
          if (content === undefined) {
            if (!isAbsolute(plan) && !plan.includes("..")) {
              const direct = join(root, plan)
              if (existsSync(direct)) {
                return textResult({ path: plan, mechanics: [], content: readFileSync(direct, "utf8") })
              }
            }
            return errResult(`Plan "${plan}" not found.${planFolder ? ` Available in ${planFolder}: ${Object.keys(loaded.plans).join(", ") || "none"}.` : ""}`)
          }
          const mechanics = loaded.mechanics.filter((m) => m.plans.includes(base)).map((m) => ({ id: m.id, name: m.name, state: m.state }))
          return textResult({ path: planFolder ? `${planFolder}/${base}` : base, mechanics, content })
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    server.registerTool(
      "get_roadmap",
      {
        title: "Read the roadmap",
        description: "Read the current roadmap order (owned by the human; agents should not reorder it unasked).",
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true },
      },
      async () => {
        store.touchMcpClient()
        try {
          const loaded = loadDisk(root, folder)
          if (!loaded.config.roadmap) return textResult({ configured: false, rows: [], todo: [] })
          const ids = new Set(loaded.mechanics.map((m) => m.id))
          const parsed = loaded.roadmap !== undefined ? roadmapOf(loaded.roadmap, folder, ids) : { rows: [], todo: [] }
          return textResult({
            file: loaded.config.roadmap,
            rows: parsed.rows,
            todo: parsed.todo,
            markdown: loaded.roadmap ?? "",
          })
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    server.registerTool(
      "check_mechanics",
      {
        title: "Check mechanics against code",
        description: "Run the game-mechanics integrity check on the current working tree and return all contradictions and unowned code notes.",
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true },
      },
      async () => {
        store.touchMcpClient()
        try {
          const loaded = loadDisk(root, folder)
          const note = unowned(loaded.config, folder, loaded.mechanics, loaded.files.all().filter(loaded.files.exists))
          return textResult(
            {
              ok: loaded.problems.length === 0,
              count: loaded.mechanics.length,
              problems: loaded.problems,
              ...(note ? { unownedNote: note } : {}),
            },
            loaded.problems.length === 0 ? "The files agree with the code." : `${loaded.problems.length} problem(s) found.`,
          )
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    // ── Workbench task & Q&A tools ───────────────────────────────────────────────────────────────────────────────────
    server.registerTool(
      "list_tasks",
      {
        title: "List workbench tasks",
        description: "List tasks dispatched by the owner from the mechanics wall, newest first.",
        inputSchema: z.object({
          status: z.array(z.enum(TASK_STATUSES)).optional().describe("Filter by statuses (default: all)."),
          intent: z.enum(TASK_INTENTS).optional().describe("Filter by intent."),
          note: z.string().optional().describe("Filter to tasks involving a mechanic id."),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ status, intent, note }) => {
        store.touchMcpClient()
        try {
          const tasks = store.listTasks({
            ...(status ? { status } : {}),
            ...(intent ? { intent } : {}),
            ...(note ? { note } : {}),
          })
          return textResult({
            count: tasks.length,
            tasks: tasks.map((t) => ({
              id: t.id,
              intent: t.intent,
              delivery: t.delivery,
              status: t.status,
              title: t.title,
              notes: t.notes,
              ...(t.pull !== undefined ? { pull: t.pull } : {}),
              ...(t.pr !== undefined ? { pr: t.pr } : {}),
              ...(t.branch ? { branch: t.branch } : {}),
              ...(t.agreedAt ? { agreedAt: t.agreedAt } : {}),
              ...(t.agreementPending ? { agreementPending: true } : {}),
              openQuestions: t.questions.filter((q) => !q.answer).length,
              updatedAt: t.updatedAt,
            })),
          })
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    server.registerTool(
      "get_task",
      {
        title: "Get a workbench task",
        description: "Read the full details, assembled prompt, owner comments, Q&A answers, and update history of a workbench task.",
        inputSchema: z.object({
          taskId: z.string().describe("The workbench task id."),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ taskId }) => {
        store.touchMcpClient()
        try {
          const task = store.getTask(taskId)
          if (!task) return errResult(`Task "${taskId}" not found.`)
          return textResult(task)
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    server.registerTool(
      "claim_task",
      {
        title: "Claim a workbench task",
        description: "Mark a task as `working` so the owner sees live in the browser UI that an agent has picked it up. Refuses done/cancelled tasks (unless `agreementPending` is true) or tasks already claimed by another agent unless `force: true`.",
        inputSchema: z.object({
          taskId: z.string(),
          agent: z.string().optional().describe("Agent name/label to display on the wall."),
          branch: z.string().optional().describe("Git branch being used."),
          message: z.string().optional().describe("Short status note shown to the owner."),
          force: z.boolean().optional().describe("Take over a task already marked `working` by another agent."),
        }),
      },
      async ({ taskId, agent, branch, message, force }) => {
        store.touchMcpClient()
        try {
          const task = store.claimTask(taskId, {
            ...(agent !== undefined ? { agent } : {}),
            ...(branch !== undefined ? { branch } : {}),
            ...(message !== undefined ? { message } : {}),
            ...(force !== undefined ? { force } : {}),
          })
          return textResult(task, `Claimed ${task.id}.`)
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    server.registerTool(
      "update_task",
      {
        title: "Update a workbench task",
        description: "Post a live progress message, record changed mechanic ids, link a branch or PR number, or change status.",
        inputSchema: z.object({
          taskId: z.string(),
          message: z.string().optional().describe("Plain-language progress update or reply for the owner."),
          status: z.enum(TASK_STATUSES).optional(),
          summary: z.string().optional(),
          branch: z.string().optional(),
          pr: z.number().int().positive().optional(),
          changed: z.array(z.string()).optional().describe("Mechanic ids edited or added."),
          agent: z.string().optional(),
        }),
      },
      async ({ taskId, ...rest }) => {
        store.touchMcpClient()
        try {
          const task = store.updateTask(taskId, rest)
          return textResult(task, `Updated ${task.id} (${task.status}).`)
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    server.registerTool(
      "ask_question",
      {
        title: "Ask the owner a question",
        description: "Post a structured question (with optional clickable choices) onto a workbench task so the owner can answer from the wall UI.",
        inputSchema: z.object({
          taskId: z.string(),
          question: z.string().describe("Clear, concise question for the owner."),
          options: z.array(z.string()).optional().describe("Optional short clickable choices (the owner can always write something else)."),
          note: z.string().optional().describe("Related mechanic id, if any."),
          agent: z.string().optional(),
        }),
      },
      async ({ taskId, question, options, note, agent }) => {
        store.touchMcpClient()
        try {
          const res = store.askQuestion(taskId, {
            question,
            ...(options !== undefined ? { options } : {}),
            ...(note !== undefined ? { note } : {}),
            ...(agent !== undefined ? { agent } : {}),
          })
          return textResult(res, `Question posted on ${taskId}. Subscribe to \`question.answered\` or check \`get_task\` for the owner's reply.`)
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    server.registerTool(
      "complete_task",
      {
        title: "Complete a workbench task",
        description: "Mark a task done with a concise player-facing summary, changed mechanic ids, and optional branch/PR link.",
        inputSchema: z.object({
          taskId: z.string(),
          summary: z.string().describe("What changed and why, in plain sentences."),
          changed: z.array(z.string()).optional().describe("Mechanic ids added or updated."),
          branch: z.string().optional(),
          pr: z.number().int().positive().optional(),
          agent: z.string().optional(),
        }),
      },
      async ({ taskId, summary, changed, branch, pr, agent }) => {
        store.touchMcpClient()
        try {
          const task = store.completeTask(taskId, {
            summary,
            ...(changed !== undefined ? { changed } : {}),
            ...(branch !== undefined ? { branch } : {}),
            ...(pr !== undefined ? { pr } : {}),
            ...(agent !== undefined ? { agent } : {}),
          })
          const shouldFetch = pr !== undefined || task.pr !== undefined || task.delivery === "draft-pr"
          if (onRefresh) await onRefresh({ fetch: shouldFetch })
          else store.requestRefresh({ fetch: shouldFetch })
          return textResult(task, `Completed ${task.id}.`)
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    server.registerTool(
      "refresh_wall",
      {
        title: "Refresh the mechanics wall",
        description: "Re-scan the repository on disk (and optionally fetch open GitHub PRs) so any connected browser refreshes immediately.",
        inputSchema: z.object({
          fetch: z.boolean().optional().default(false).describe("Also fetch origin and open GitHub pull requests."),
        }),
      },
      async ({ fetch }) => {
        store.touchMcpClient()
        try {
          if (onRefresh) {
            await onRefresh({ fetch })
            return textResult({ refreshed: true, fetched: fetch, via: "server" }, "Refreshed.")
          }
          const signal = store.requestRefresh({ fetch })
          return textResult(
            {
              refreshed: false,
              requested: true,
              fetched: fetch,
              requestedAt: signal.requestedAt,
              via: "store",
              note: "Signaled workbench store; a running `mechanics serve` process will refresh automatically.",
            },
            "Refresh signal written to workbench store.",
          )
        } catch (e) {
          return errResult((e as Error).message)
        }
      },
    )

    // ── Resources ────────────────────────────────────────────────────────────────────────────────────────────────────
    server.registerResource(
      "overview",
      "mechanics://overview",
      { title: "Mechanics overview", description: "All mechanics, states, roadmap, and check problems.", mimeType: "application/json" },
      async (uri) => {
        store.touchMcpClient()
        const loaded = loadDisk(root, folder)
        const ids = new Set(loaded.mechanics.map((m) => m.id))
        const road = loaded.roadmap !== undefined ? roadmapOf(loaded.roadmap, folder, ids) : { rows: [], todo: [] }
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(
                { title: loaded.config.title, areas: loaded.config.areas, mechanics: loaded.mechanics, roadmap: road.rows, problems: loaded.problems },
                null,
                2,
              ),
            },
          ],
        }
      },
    )

    server.registerResource(
      "roadmap",
      "mechanics://roadmap",
      { title: "Mechanics roadmap", description: "Current roadmap markdown in the owner's order.", mimeType: "text/markdown" },
      async (uri) => {
        store.touchMcpClient()
        const loaded = loadDisk(root, folder)
        return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: loaded.roadmap ?? "" }] }
      },
    )

    server.registerResource(
      "tasks",
      "mechanics://tasks",
      { title: "Workbench tasks", description: "Tasks and Q&A from the mechanics workbench.", mimeType: "application/json" },
      async (uri) => {
        store.touchMcpClient()
        return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(store.listTasks(), null, 2) }] }
      },
    )

    server.registerResource(
      "mechanic",
      new ResourceTemplate("mechanics://mechanic/{id}", {
        list: async () => {
          store.touchMcpClient()
          const loaded = loadDisk(root, folder)
          return {
            resources: loaded.mechanics.map((m) => ({
              uri: `mechanics://mechanic/${m.id}`,
              name: m.name,
              description: `${m.state} (${m.area})`,
              mimeType: "text/markdown",
            })),
          }
        },
      }),
      { title: "Mechanic file", description: "Raw markdown of one mechanic file.", mimeType: "text/markdown" },
      async (uri, vars) => {
        store.touchMcpClient()
        const id = String(vars["id"] ?? "")
        const rel = `${folder}/${id}.md`
        const files = onDisk(root)
        if (!/^[a-z0-9][a-z0-9-]*$/i.test(id) || !files.exists(rel)) {
          throw new Error(`Mechanic "${id}" not found.`)
        }
        return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: files.read([rel])[0]! }] }
      },
    )

    // ── Prompts ──────────────────────────────────────────────────────────────────────────────────────────────────────
    server.registerPrompt(
      "work_on_next_task",
      {
        title: "Work on the next workbench task",
        description: "Pick up the next queued task or pending PR agreement (or a specific taskId) from the mechanics wall and work on it end to end.",
        argsSchema: z.object({
          taskId: z.string().optional().describe("Specific task id to work on; defaults to the oldest queued task or pending PR agreement."),
        }),
      },
      async ({ taskId }) => {
        store.touchMcpClient()
        const allOldestFirst = [...store.listTasks()].reverse()
        const task = taskId
          ? store.getTask(taskId)
          : (allOldestFirst.find((t) => t.status === "queued") ??
            allOldestFirst.find((t) => t.agreementPending && t.status !== "cancelled"))
        let text: string
        if (!task) {
          text =
            "There are currently no queued workbench tasks or pending PR agreements. Call `list_tasks` to check waiting/active tasks or `get_overview` to inspect the project."
        } else if (task.agreementPending && task.agreedAt) {
          const prLabel =
            task.pr !== undefined ? `pull request #${task.pr}` : task.branch ? `branch \`${task.branch}\`` : "the draft pull request"
          const agreedNote = [...task.updates].reverse().find((u) => u.kind === "agreed")?.message
          text = [
            `The owner agreed to workbench task \`${task.id}\` (**${task.title}**) on **${task.agreedAt}**.`,
            `1. Call \`claim_task\` with \`taskId: "${task.id}"\`.`,
            `2. Add \`Agreed: ${task.agreedAt}\` on its own line right under \`## Answers to comments\` in the description of ${prLabel} (and follow the agreement rules: ready/merge doc-only notes that need no code, or keep live-mechanic edits as a draft until built with code).`,
            ...(agreedNote ? [`   Owner note: ${agreedNote}`] : []),
            `3. Run \`check_mechanics\` if you changed files, then call \`complete_task\` on \`${task.id}\` (passing \`pr\` if opened/updated) so the wall fetches the updated PR and clears the pending agreement.`,
          ].join("\n")
        } else {
          text = [
            `Work on workbench task \`${task.id}\` (${task.intent}, delivery: ${task.delivery}): **${task.title}**.`,
            `1. Call \`claim_task\` with \`taskId: "${task.id}"\`.`,
            `2. Read the referenced mechanics (${task.notes.join(", ") || "see prompt"}) and their dependencies/plans with \`get_mechanic\` and \`get_plan\`.`,
            `3. Follow the task instructions below:`,
            "",
            task.prompt,
            "",
            `4. If anything is ambiguous, call \`ask_question\` on \`${task.id}\` with concise options and wait for the owner's answer.`,
            `5. Run \`check_mechanics\` (and the project's tests/build if you changed code), then call \`complete_task\` with your summary and changed mechanic ids.`,
          ].join("\n")
        }
        return { messages: [{ role: "user", content: { type: "text", text } }] }
      },
    )

    server.registerPrompt(
      "watch_workbench",
      {
        title: "Watch the mechanics workbench (optional MCP Events)",
        description: "Optional live-wakeup prompt for harnesses that support SEP-3415 MCP Events.",
      },
      async () => {
        store.touchMcpClient()
        return {
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: [
                  "If this harness supports MCP Events (`io.modelcontextprotocol/events`), subscribe to `task.created`, `question.answered`, `task.agreed`, and `task.feedback` on the `game-mechanics` server.",
                  "When a `task.created` event arrives: call `claim_task`, inspect the relevant mechanics/plans via `get_mechanic` and `get_plan`, execute according to the task's `intent` (`draft`, `plan`, `build`, `review`, `ask`) and `delivery` (`draft-pr` vs `direct`), ask clarifying questions via `ask_question` when needed, run `check_mechanics`, and finish with `complete_task`.",
                  "When `question.answered`, `task.agreed`, or `task.feedback` arrives: call `get_task` and continue the task accordingly.",
                  "If this harness does not support native MCP Events, use `work_on_next_task` or stream events with `npx mechanics watch`.",
                ].join("\n"),
              },
            },
          ],
        }
      },
    )

    return server
  }

  return { factory, events }
}
