/**
 * Live workbench server (`mechanics serve`): wraps `startLiveServer()` with:
 * - Dual-era MCP Streamable HTTP endpoint (`/mcp`) with SEP-3415 Events (`io.modelcontextprotocol/events`)
 * - Durable task queue & Q&A endpoints (`/api/tasks`, `/api/talk`, `/api/tasks/:id/{answer,agree,feedback}`)
 * - Consistent agreement: local/direct tasks stamp `agreed: YYYY-MM-DD` on their mechanic files; PR tasks emit `task.agreed`
 * - Cross-process `refresh_wall` bridge (from `mechanics mcp`) and `mechanics.changed` events on disk edits
 */
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { toNodeHandler } from "@modelcontextprotocol/node"
import { createMcpHandler } from "@modelcontextprotocol/server"
import type { EventsOptions } from "@modelcontextprotocol/server/ext/events"
import { setMechanicAgreed } from "../edit.ts"
import { CONFIG } from "../load.ts"
import { createMechanicsMcp } from "../mcp/server.ts"
import { Repo, type Pull } from "../overview/repo.ts"
import type { Config } from "../types.ts"
import {
  TASK_DELIVERIES,
  TASK_INTENTS,
  WorkbenchStore,
  defaultDeliveryFor,
  localStampTargets,
  type TaskDelivery,
  type TaskIntent,
  type TaskItem,
} from "../workbench/store.ts"
import { startLiveServer, type LiveServer } from "./server.ts"

export type WorkbenchOptions = {
  root: string
  folder?: string
  port?: number
  host?: string
  offline?: boolean
  pulls?: Pull[]
  eventsOptions?: Partial<EventsOptions>
  say?: (words: string) => void
}

export type WorkbenchServer = {
  url: string
  mcpUrl: string
  port: number
  store: WorkbenchStore
  refresh: (opts?: { fetch?: boolean }) => void
  close: () => Promise<void>
}

function readConfig(root: string, folder: string): Config | undefined {
  try {
    return JSON.parse(readFileSync(join(root, folder, CONFIG), "utf8")) as Config
  } catch {
    return undefined
  }
}

export async function startWorkbenchServer(options: WorkbenchOptions): Promise<WorkbenchServer> {
  const folder = options.folder ?? "docs/mechanics"
  const say = options.say ?? (() => {})
  const repo = new Repo(options.root)
  const own = resolve(repo.root, repo.git("rev-parse", "--git-common-dir").trim(), "mechanics")
  const store = new WorkbenchStore(own)
  const cfg = readConfig(repo.root, folder)
  const plansDir = cfg?.plans?.folder
  const roadmapFile = cfg?.roadmap

  let live: LiveServer | undefined
  let activeMcpStreams = 0
  const isAgentConnected = () => activeMcpStreams > 0 || store.hasActiveMcpClient()
  const isEventSubscriberActive = () => store.hasActiveEventSubscriber()
  const agentFlags = () => ({ agentConnected: isAgentConnected(), eventSubscriberActive: isEventSubscriberActive() })

  const { factory } = createMechanicsMcp({
    root: repo.root,
    folder,
    store,
    onRefresh: (opts) => live?.refresh(opts),
    ...(options.eventsOptions ? { eventsOptions: options.eventsOptions } : {}),
  })
  const mcpHandler = createMcpHandler(factory, {
    onerror: (e) => say(`[mcp] ${e.message}`),
  })
  const mcpNodeHandler = toNodeHandler(mcpHandler, {
    onerror: (e) => say(`[mcp] ${e.message}`),
  })

  const isDocFile = (rel: string): boolean => {
    const norm = rel.replaceAll("\\", "/").replace(/^\.\//, "")
    if (norm === folder || norm.startsWith(`${folder}/`)) return true
    if (plansDir && (norm === plansDir || norm.startsWith(`${plansDir}/`))) return true
    if (roadmapFile && norm === roadmapFile) return true
    return false
  }

  live = await startLiveServer({
    root: options.root,
    folder,
    ...(options.port !== undefined ? { port: options.port } : {}),
    ...(options.host !== undefined ? { host: options.host } : {}),
    ...(options.offline !== undefined ? { offline: options.offline } : {}),
    ...(options.pulls !== undefined ? { pulls: options.pulls } : {}),
    say,
    extraBootstrap: (boundUrl) => ({ mcpUrl: `${boundUrl}/mcp` }),
    onOwnerEdit: (kind, detail) => {
      try {
        store.recordMechanicsChanged(kind, detail)
      } catch (e) {
        say(`[workbench] ${(e as Error).message}`)
      }
    },
    onFilesChanged: (files) => {
      const docFiles = files.filter(isDocFile)
      if (docFiles.length === 0) return
      try {
        store.recordMechanicsChanged("files", { files: docFiles })
      } catch (e) {
        say(`[workbench] ${(e as Error).message}`)
      }
    },
    extraRoute: async (req, res, ctx) => {
      const { path, method, readJson, sendJson, buildOverview, broadcast, clearCache, noteWritten } = ctx

      if (path === "/mcp") {
        store.touchMcpClient()
        if (method === "GET") {
          activeMcpStreams++
          let done = false
          const dec = () => {
            if (done) return
            done = true
            activeMcpStreams = Math.max(0, activeMcpStreams - 1)
          }
          res.once("close", dec)
          res.once("finish", dec)
        }
        await mcpNodeHandler(req, res)
        return true
      }

      if (method === "GET" && path === "/api/tasks") {
        sendJson(200, { tasks: store.listTasks(), talk: store.getTalk() ?? null, ...agentFlags() })
        return true
      }

      if (method === "PUT" && path === "/api/talk") {
        const body = await readJson()
        store.setTalk(body)
        sendJson(200, { ok: true })
        return true
      }

      if (method === "POST" && path === "/api/tasks") {
        const body = await readJson()
        const intent = String(body["intent"] ?? "draft") as TaskIntent
        if (!TASK_INTENTS.includes(intent)) {
          sendJson(400, { error: `Invalid intent "${intent}".` })
          return true
        }
        const delivery = (body["delivery"] !== undefined ? String(body["delivery"]) : defaultDeliveryFor(intent)) as TaskDelivery
        if (!TASK_DELIVERIES.includes(delivery)) {
          sendJson(400, { error: `Invalid delivery "${delivery}".` })
          return true
        }
        const prompt = typeof body["prompt"] === "string" ? body["prompt"].trim() : ""
        if (!prompt) {
          sendJson(400, { error: "Task prompt is required." })
          return true
        }
        const title = typeof body["title"] === "string" ? body["title"] : `${intent} task`
        const notes = Array.isArray(body["notes"]) ? body["notes"].map(String) : []
        const remarkIds = Array.isArray(body["remarkIds"]) ? body["remarkIds"].map(String) : []
        const pull = typeof body["pull"] === "number" && Number.isInteger(body["pull"]) ? body["pull"] : undefined
        const items = Array.isArray(body["items"]) ? (body["items"] as TaskItem[]) : []
        const created = store.createTask({
          intent,
          delivery,
          title,
          notes,
          ...(remarkIds.length > 0 ? { remarkIds } : {}),
          ...(pull !== undefined ? { pull } : {}),
          items,
          prompt,
        })
        broadcast("tasks", { reason: "created", taskId: created.task.id })
        sendJson(201, { ...created, ...agentFlags() })
        return true
      }

      const taskMatch = /^\/api\/tasks\/([^/]+)\/(answer|agree|feedback)$/.exec(path)
      if (method === "POST" && taskMatch) {
        const [, rawId, action] = taskMatch
        const taskId = decodeURIComponent(rawId!)
        const body = await readJson()
        if (action === "answer") {
          const questionId = String(body["questionId"] ?? "")
          const answer = String(body["answer"] ?? "")
          const out = store.answerQuestion(taskId, questionId, answer)
          broadcast("tasks", { reason: "answered", taskId })
          sendJson(200, { ...out, ...agentFlags() })
          return true
        }
        if (action === "agree") {
          if (body["resend"] === true) {
            const out = store.resendAgreement(taskId)
            broadcast("tasks", { reason: "agreed", taskId })
            sendJson(200, { ...out, stamped: [], ...agentFlags() })
            return true
          }
          const on = typeof body["on"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body["on"]) ? body["on"] : new Date().toISOString().slice(0, 10)
          const message = typeof body["message"] === "string" ? body["message"] : undefined
          const existing = store.getTask(taskId)
          if (!existing) {
            sendJson(404, { error: `Task "${taskId}" not found.` })
            return true
          }
          const out = store.agreeTask(taskId, on, message)
          const stamped: string[] = []
          let overview: ReturnType<typeof buildOverview> | undefined
          const targets = localStampTargets(out.task)
          if (targets.length > 0) {
            for (const noteId of targets) {
              if (!existsSync(join(repo.root, folder, `${noteId}.md`))) continue
              try {
                const edited = setMechanicAgreed(repo.root, folder, noteId, on)
                noteWritten(edited.file)
                stamped.push(noteId)
              } catch {
                // Skip files that cannot be stamped (e.g. non-existent or malformed)
              }
            }
            if (stamped.length > 0) {
              clearCache()
              overview = buildOverview("local")
              broadcast("overview", { reason: "agreed", notes: stamped })
            }
          }
          broadcast("tasks", { reason: "agreed", taskId })
          sendJson(200, { ...out, stamped, ...(overview ? { overview } : {}), ...agentFlags() })
          return true
        }
        if (action === "feedback") {
          const message = typeof body["message"] === "string" ? body["message"] : ""
          const out = store.addFeedback(taskId, message, {
            reopen: body["reopen"] === true,
            cancel: body["cancel"] === true,
          })
          broadcast("tasks", { reason: "feedback", taskId })
          sendJson(200, { ...out, talk: store.getTalk() ?? null, ...agentFlags() })
          return true
        }
      }

      return false
    },
  })

  // Watch workbench.json for updates from `mechanics mcp` (stdio) or another process.
  let lastHandledRefreshAt: string | undefined
  try {
    lastHandledRefreshAt = store.getRefreshSignal().requestedAt
  } catch {
    lastHandledRefreshAt = undefined
  }
  const unwatchStore = store.watchFile(() => {
    try {
      const sig = store.getRefreshSignal()
      if (sig.requestedAt && sig.requestedAt !== lastHandledRefreshAt) {
        lastHandledRefreshAt = sig.requestedAt
        live?.refresh({ fetch: sig.fetch })
      }
    } catch {
      // Ignore corrupt store in background watcher; explicit API calls surface the error.
    }
    live?.broadcast("tasks", { reason: "store" })
  })

  return {
    url: live.url,
    mcpUrl: `${live.url}/mcp`,
    port: live.port,
    store,
    refresh: (opts) => live?.refresh(opts),
    async close() {
      unwatchStore()
      await mcpHandler.close()
      await live?.close()
    },
  }
}
