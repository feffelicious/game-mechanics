/**
 * Local workbench HTTP server combining:
 * - The interactive mechanics map (`/`) with live refresh and local working-tree toggle
 * - Workbench REST + SSE API (`/api/*`) for tasks, Q&A, talk persistence, and safe owner edits
 * - Dual-era MCP Streamable HTTP endpoint (`/mcp`) with SEP-3415 Events (`io.modelcontextprotocol/events`)
 *
 * Binds strictly to localhost and validates Host/Origin headers against DNS rebinding.
 */
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http"
import { existsSync, mkdtempSync, readFileSync, rmSync, watch, type FSWatcher } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from "@modelcontextprotocol/node"
import { createMcpHandler } from "@modelcontextprotocol/server"
import type { EventsOptions } from "@modelcontextprotocol/server/ext/events"
import { createIdeaMechanic, reorderRoadmap, setMechanicAgreed } from "../edit.ts"
import { CONFIG } from "../load.ts"
import { createMechanicsMcp } from "../mcp/server.ts"
import { collect } from "../overview/collect.ts"
import { html } from "../overview/html.ts"
import { Repo, type Pull } from "../overview/repo.ts"
import type { Overview } from "../overview/types.ts"
import { TASK_DELIVERIES, TASK_INTENTS, WorkbenchStore, type TaskDelivery, type TaskIntent, type TaskItem } from "../workbench/store.ts"

const MAX_BODY_BYTES = 2 * 1024 * 1024

export type ServeOptions = {
  root: string
  folder?: string
  port?: number
  host?: string
  offline?: boolean
  /** Pre-supplied pulls (for tests without GitHub). */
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

const why = (e: unknown) => {
  const { code, stderr, message } = e as { code?: string; stderr?: string; message: string }
  if (code === "ENOENT") return "the GitHub command line tool, gh, isn’t installed"
  return (stderr?.trim().split("\n").pop() || message.split("\n")[0]!).replace(/\.$/, "")
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buf.length
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("Request body too large."), { status: 413 })
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim()
  if (raw === "") return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw Object.assign(new Error("Invalid JSON body."), { status: 400 })
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw Object.assign(new Error("Expected a JSON object."), { status: 400 })
  }
  return parsed as Record<string, unknown>
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body)
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
  res.end(text)
}

export async function startWorkbenchServer(options: ServeOptions): Promise<WorkbenchServer> {
  const folder = options.folder ?? "docs/mechanics"
  const host = options.host ?? "127.0.0.1"
  const say = options.say ?? (() => {})
  const repo = new Repo(options.root)
  const own = resolve(repo.root, repo.git("rev-parse", "--git-common-dir").trim(), "mechanics")
  const store = new WorkbenchStore(own)
  const page = repo.page()

  let pulls: Pull[] | undefined = options.pulls
  let pullsMissing: string | undefined = options.offline ? "Running offline." : undefined
  let stale: string | undefined = options.offline ? "running offline" : undefined

  const fetchRemote = () => {
    if (options.offline || options.pulls !== undefined) return
    const { ref, name } = repo.main()
    pullsMissing = undefined
    stale = undefined
    if (page) {
      try {
        pulls = repo.pulls(page)
      } catch (e) {
        pullsMissing = `They couldn’t be read: ${why(e)}.`
      }
    } else {
      pullsMissing = "They are read from GitHub, and this project isn’t there."
    }
    if (ref.startsWith("origin/")) {
      try {
        repo.git("fetch", "--quiet", "--no-tags", "origin", name, ...(pulls ?? []).map((p) => `refs/pull/${p.number}/head`))
      } catch (e) {
        stale = `${name} couldn’t be fetched: ${why(e)}`
      }
    }
  }
  fetchRemote()

  const cache = new Map<"main" | "local", Overview>()

  const buildOverview = (source: "main" | "local"): Overview => {
    const cached = cache.get(source)
    if (cached) return cached
    let { ref, name } = repo.main()
    const has = (at: string) => repo.ask("rev-parse", "--verify", "--quiet", `${at}:./${folder}/${CONFIG}`) !== undefined
    if (!has(ref)) {
      ref = "HEAD"
      name = repo.branch()
    }
    // Keep trial-merge trees out of the repo's real object store, just like `mechanics map`.
    const objects = resolve(repo.root, repo.git("rev-parse", "--git-path", "objects").trim())
    const scratch = mkdtempSync(join(tmpdir(), "mechanics-serve-"))
    const prevAlt = process.env["GIT_ALTERNATE_OBJECT_DIRECTORIES"]
    const prevObj = process.env["GIT_OBJECT_DIRECTORY"]
    process.env["GIT_ALTERNATE_OBJECT_DIRECTORIES"] = objects.replaceAll("\\", "/")
    process.env["GIT_OBJECT_DIRECTORY"] = scratch.replaceAll("\\", "/")
    try {
      const now = repo.git("rev-parse", `${ref}^{commit}`).trim()
      const looksFile = join(own, "looks.json")
      let last: string | undefined
      try {
        const was = JSON.parse(readFileSync(looksFile, "utf8")) as { shown?: string; before?: string }
        last = was.shown === now ? was.before : was.shown
      } catch {
        last = undefined
      }
      const data = collect({
        repo,
        folder,
        now,
        branch: name,
        includeLocal: true,
        source,
        say,
        made: new Date().toISOString(),
        links: page ? `${page}/blob/${name}/` : `${pathToFileURL(repo.root).href}/`,
        ...(page !== undefined ? { page } : {}),
        ...(pulls ? { pulls } : {}),
        ...(pullsMissing !== undefined ? { pullsMissing } : {}),
        ...(stale !== undefined ? { stale } : {}),
        ...(last !== undefined ? { last } : {}),
      })
      cache.set(source, data)
      return data
    } finally {
      if (prevAlt === undefined) delete process.env["GIT_ALTERNATE_OBJECT_DIRECTORIES"]
      else process.env["GIT_ALTERNATE_OBJECT_DIRECTORIES"] = prevAlt
      if (prevObj === undefined) delete process.env["GIT_OBJECT_DIRECTORY"]
      else process.env["GIT_OBJECT_DIRECTORY"] = prevObj
      rmSync(scratch, { recursive: true, force: true })
    }
  }

  // ── SSE fan-out for live browser tabs ────────────────────────────────────────────────────────────────────────────
  const sseClients = new Set<ServerResponse>()
  const broadcast = (event: "overview" | "tasks", payload: Record<string, unknown> = {}) => {
    const frame = `event: ${event}\ndata: ${JSON.stringify({ at: new Date().toISOString(), ...payload })}\n\n`
    for (const res of sseClients) {
      if (res.destroyed || res.writableEnded) {
        sseClients.delete(res)
        continue
      }
      try {
        res.write(frame)
      } catch {
        sseClients.delete(res)
      }
    }
  }

  const refresh = (opts: { fetch?: boolean } = {}) => {
    if (opts.fetch) fetchRemote()
    cache.clear()
    broadcast("overview", { fetched: !!opts.fetch })
  }

  // ── MCP endpoint ─────────────────────────────────────────────────────────────────────────────────────────────────
  const { factory } = createMechanicsMcp({
    root: repo.root,
    folder,
    store,
    onRefresh: (opts) => refresh(opts),
    ...(options.eventsOptions ? { eventsOptions: options.eventsOptions } : {}),
  })
  const mcpHandler = createMcpHandler(factory, {
    onerror: (e) => say(`[mcp] ${e.message}`),
  })
  const mcpNodeHandler = toNodeHandler(mcpHandler, {
    onerror: (e) => say(`[mcp] ${e.message}`),
  })

  // ── Watch mechanics folder, plans folder, and workbench store ────────────────────────────────────────────────────
  const watchers: FSWatcher[] = []
  let watchTimer: ReturnType<typeof setTimeout> | undefined
  const scheduleOverviewRefresh = () => {
    clearTimeout(watchTimer)
    watchTimer = setTimeout(() => {
      cache.clear()
      broadcast("overview", { reason: "files" })
    }, 180)
  }
  const watchDir = (dir: string) => {
    if (!existsSync(dir)) return
    try {
      const w = watch(dir, () => scheduleOverviewRefresh())
      w.on("error", () => {})
      watchers.push(w)
    } catch {
      // ignore platforms where fs.watch isn't supported for this directory
    }
  }
  watchDir(join(repo.root, folder))
  try {
    const cfg = JSON.parse(readFileSync(join(repo.root, folder, CONFIG), "utf8")) as { plans?: { folder?: string } }
    if (cfg.plans?.folder) watchDir(join(repo.root, cfg.plans.folder))
  } catch {
    // ignore
  }
  const unwatchStore = store.watchFile(() => broadcast("tasks"))

  // ── HTTP Server ──────────────────────────────────────────────────────────────────────────────────────────────────
  const checkHost = localhostHostValidation()
  const checkOrigin = localhostOriginValidation()
  let boundUrl = ""
  let boundMcpUrl = ""

  const server: HttpServer = createServer(async (req, res) => {
    if (!checkHost(req, res)) {
      say(`[http] rejected Host=${req.headers.host ?? "<none>"} for ${req.method} ${req.url}`)
      return
    }
    if (!checkOrigin(req, res)) {
      say(`[http] rejected Origin=${req.headers.origin ?? "<none>"} for ${req.method} ${req.url}`)
      return
    }
    const parsedUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? host}`)
    const path = parsedUrl.pathname
    const method = (req.method ?? "GET").toUpperCase()

    // MCP Streamable HTTP endpoint (2026-07-28 + 2025-11-25 + SEP-3415 Events).
    if (path === "/mcp") {
      await mcpNodeHandler(req, res)
      return
    }

    try {
      if (method === "GET" && path === "/favicon.ico") {
        res.writeHead(204)
        res.end()
        return
      }

      if (method === "GET" && path === "/") {
        const source = parsedUrl.searchParams.get("source") === "main" ? "main" : "local"
        const overview = buildOverview(source)
        const pageHtml = html(overview, { mcpUrl: boundMcpUrl, source, branch: repo.branch(), folder })
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
        res.end(pageHtml)
        return
      }

      if (method === "GET" && path === "/api/overview") {
        const source = parsedUrl.searchParams.get("source") === "main" ? "main" : "local"
        sendJson(res, 200, buildOverview(source))
        return
      }

      if (method === "POST" && path === "/api/refresh") {
        const body = await readJsonBody(req)
        const source = body["source"] === "main" ? "main" : "local"
        refresh({ fetch: body["fetch"] === true })
        sendJson(res, 200, buildOverview(source))
        return
      }

      if (method === "GET" && path === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        })
        res.flushHeaders?.()
        res.write(`event: ready\ndata: ${JSON.stringify({ mcpUrl: boundMcpUrl })}\n\n`)
        sseClients.add(res)
        req.on("close", () => sseClients.delete(res))
        return
      }

      if (method === "GET" && path === "/api/tasks") {
        sendJson(res, 200, { tasks: store.listTasks(), talk: store.getTalk() ?? null })
        return
      }

      if (method === "PUT" && path === "/api/talk") {
        const body = await readJsonBody(req)
        store.setTalk(body)
        sendJson(res, 200, { ok: true })
        return
      }

      if (method === "POST" && path === "/api/tasks") {
        const body = await readJsonBody(req)
        const intent = String(body["intent"] ?? "draft") as TaskIntent
        if (!TASK_INTENTS.includes(intent)) return sendJson(res, 400, { error: `Invalid intent "${intent}".` })
        const delivery = (body["delivery"] !== undefined ? String(body["delivery"]) : "direct") as TaskDelivery
        if (!TASK_DELIVERIES.includes(delivery)) return sendJson(res, 400, { error: `Invalid delivery "${delivery}".` })
        const prompt = typeof body["prompt"] === "string" ? body["prompt"].trim() : ""
        if (!prompt) return sendJson(res, 400, { error: "Task prompt is required." })
        const title = typeof body["title"] === "string" ? body["title"] : `${intent} task`
        const notes = Array.isArray(body["notes"]) ? body["notes"].filter((n): n is string => typeof n === "string") : []
        const pull = typeof body["pull"] === "number" && Number.isInteger(body["pull"]) ? body["pull"] : undefined
        const items = Array.isArray(body["items"]) ? (body["items"] as TaskItem[]) : []
        const created = store.createTask({ intent, delivery, title, notes, ...(pull !== undefined ? { pull } : {}), items, prompt })
        broadcast("tasks", { taskId: created.task.id })
        sendJson(res, 201, created)
        return
      }

      const taskAction = /^\/api\/tasks\/([^/]+)\/(answer|agree|feedback)$/.exec(path)
      if (method === "POST" && taskAction) {
        const taskId = decodeURIComponent(taskAction[1]!)
        const action = taskAction[2]!
        const body = await readJsonBody(req)
        if (action === "answer") {
          const out = store.answerQuestion(taskId, String(body["questionId"] ?? ""), String(body["answer"] ?? ""))
          broadcast("tasks", { taskId })
          return sendJson(res, 200, out)
        }
        if (action === "agree") {
          const on = typeof body["on"] === "string" ? body["on"] : new Date().toISOString().slice(0, 10)
          const msg = typeof body["message"] === "string" ? body["message"] : undefined
          const out = store.agreeTask(taskId, on, msg)
          broadcast("tasks", { taskId })
          return sendJson(res, 200, out)
        }
        const out = store.addFeedback(taskId, String(body["message"] ?? ""), {
          reopen: body["reopen"] === true,
          cancel: body["cancel"] === true,
        })
        broadcast("tasks", { taskId })
        return sendJson(res, 200, out)
      }

      // ── Direct safe owner file edits ─────────────────────────────────────────────────────────────────────────────
      if (method === "POST" && path === "/api/edit/agreed") {
        const body = await readJsonBody(req)
        const id = String(body["id"] ?? "")
        const date = body["date"] === null ? null : String(body["date"] ?? "")
        const resEdit = setMechanicAgreed(repo.root, folder, id, date)
        store.recordMechanicsChanged("agreed", { file: resEdit.file, note: id, agreed: date })
        cache.clear()
        const overview = buildOverview("local")
        broadcast("overview", { reason: "agreed", note: id })
        sendJson(res, 200, { ...resEdit, overview })
        return
      }

      if (method === "POST" && path === "/api/edit/roadmap") {
        const body = await readJsonBody(req)
        const order = Array.isArray(body["order"]) ? body["order"].map(Number) : []
        const resEdit = reorderRoadmap(repo.root, folder, order)
        store.recordMechanicsChanged("roadmap", { file: resEdit.file })
        cache.clear()
        const overview = buildOverview("local")
        broadcast("overview", { reason: "roadmap" })
        sendJson(res, 200, { ...resEdit, overview })
        return
      }

      if (method === "POST" && path === "/api/edit/idea") {
        const body = await readJsonBody(req)
        const resEdit = createIdeaMechanic(repo.root, folder, {
          ...(typeof body["id"] === "string" && body["id"].trim() ? { id: body["id"] } : {}),
          name: String(body["name"] ?? ""),
          area: String(body["area"] ?? ""),
          description: String(body["description"] ?? ""),
          ...(Array.isArray(body["dependsOn"]) ? { dependsOn: body["dependsOn"].map(String) } : {}),
        })
        store.recordMechanicsChanged("idea", { file: resEdit.file, note: resEdit.id })
        cache.clear()
        const overview = buildOverview("local")
        broadcast("overview", { reason: "idea", note: resEdit.id })
        sendJson(res, 201, { ...resEdit, overview })
        return
      }

      sendJson(res, 404, { error: "Not found." })
    } catch (e) {
      const err = e as Error & { status?: number }
      sendJson(res, err.status ?? 400, { error: err.message })
    }
  })

  const keepalive = setInterval(() => {
    for (const res of sseClients) {
      if (!res.destroyed && !res.writableEnded) {
        try {
          res.write(": ping\n\n")
        } catch {
          sseClients.delete(res)
        }
      }
    }
  }, 20_000)
  keepalive.unref?.()

  await new Promise<void>((ok, fail) => {
    server.once("error", fail)
    server.listen(options.port ?? 4173, host, () => {
      server.off("error", fail)
      ok()
    })
  })
  const addr = server.address()
  const port = typeof addr === "object" && addr ? addr.port : (options.port ?? 4173)
  boundUrl = `http://${host}:${port}`
  boundMcpUrl = `${boundUrl}/mcp`

  return {
    url: boundUrl,
    mcpUrl: boundMcpUrl,
    port,
    store,
    refresh,
    async close() {
      clearInterval(keepalive)
      clearTimeout(watchTimer)
      unwatchStore()
      for (const w of watchers) w.close()
      for (const res of sseClients) {
        try {
          res.end()
        } catch {
          // ignore
        }
      }
      sseClients.clear()
      await mcpHandler.close()
      await new Promise<void>((ok) => server.close(() => ok()))
    },
  }
}
