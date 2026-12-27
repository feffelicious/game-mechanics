/**
 * Local live map server (`mechanics serve`):
 * - Interactive mechanics map (`/`) with live SSE refresh and local working-tree vs `main` view
 * - Safe owner edits (`/api/edit/agreed`, `/api/edit/roadmap`, `/api/edit/idea`)
 * - Watches mechanics, plans, and game code files so contradictions appear automatically
 *
 * Binds strictly to localhost and validates Host/Origin headers against DNS rebinding.
 */
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, watch, type FSWatcher } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { createIdeaMechanic, reorderRoadmap, setMechanicAgreed } from "../edit.ts"
import { CONFIG } from "../load.ts"
import { collect } from "../overview/collect.ts"
import { html, type LiveBootstrap } from "../overview/html.ts"
import { Repo, type Pull } from "../overview/repo.ts"
import type { Overview } from "../overview/types.ts"
import type { Config } from "../types.ts"
import { guardLocalhost } from "./httpGuard.ts"

const MAX_BODY_BYTES = 2 * 1024 * 1024
const IGNORED_DIRS = new Set([".git", "node_modules", "dist", "build", ".next", "coverage"])

export type ServeOptions = {
  root: string
  folder?: string
  port?: number
  host?: string
  offline?: boolean
  /** Pre-supplied pulls (for tests without GitHub). */
  pulls?: Pull[]
  say?: (words: string) => void
  /** Optional extension points used by higher-level workbench features (e.g. MCP + tasks). */
  extraBootstrap?: (boundUrl: string) => Partial<LiveBootstrap>
  extraRoute?: (
    req: IncomingMessage,
    res: ServerResponse,
    ctx: {
      path: string
      method: string
      url: URL
      readJson: () => Promise<Record<string, unknown>>
      sendJson: (status: number, body: unknown) => void
      buildOverview: (source: "main" | "local") => Overview
      broadcast: (event: string, payload?: Record<string, unknown>) => void
      clearCache: () => void
      noteWritten: (relPath: string, content?: string) => void
    },
  ) => Promise<boolean> | boolean
  onOwnerEdit?: (kind: "agreed" | "roadmap" | "idea", detail: Record<string, unknown>) => void
  onFilesChanged?: (paths: string[]) => void
}

export type LiveServer = {
  url: string
  port: number
  repo: Repo
  broadcast: (event: string, payload?: Record<string, unknown>) => void
  refresh: (opts?: { fetch?: boolean }) => void
  close: () => Promise<void>
}

const why = (e: unknown) => {
  const { code, stderr, message } = e as { code?: string; stderr?: string; message: string }
  if (code === "ENOENT") return "the GitHub command line tool, gh, isn’t installed"
  return (stderr?.trim().split("\n").pop() || message.split("\n")[0]!).replace(/\.$/, "")
}

export async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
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

export function sendJson(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body)
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
  res.end(text)
}

function readConfig(root: string, folder: string): Config | undefined {
  try {
    return JSON.parse(readFileSync(join(root, folder, CONFIG), "utf8")) as Config
  } catch {
    return undefined
  }
}

export async function startLiveServer(options: ServeOptions): Promise<LiveServer> {
  const folder = options.folder ?? "docs/mechanics"
  const host = options.host ?? "127.0.0.1"
  const say = options.say ?? (() => {})
  const repo = new Repo(options.root)
  const gitDir = resolve(repo.root, repo.git("rev-parse", "--git-dir").trim())
  const gitCommonDir = resolve(repo.root, repo.git("rev-parse", "--git-common-dir").trim())
  const own = join(gitCommonDir, "mechanics")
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
  const broadcast = (event: string, payload: Record<string, unknown> = {}) => {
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

  // ── Watch mechanics, plans, game code, and git metadata (commits / branch switches) ──────────────────────────────
  const watchers: FSWatcher[] = []
  let watchTimer: ReturnType<typeof setTimeout> | undefined
  let pendingPaths = new Set<string>()
  let pendingGit = false
  /** Exact content written by our own API endpoints, so OS watch echoes never trigger a duplicate rebuild. */
  const writtenByUs = new Map<string, string>()
  const noteWritten = (relPath: string, content?: string) => {
    const norm = relPath.replaceAll("\\", "/").replace(/^\.\//, "")
    if (content !== undefined) {
      writtenByUs.set(norm, content)
      return
    }
    try {
      writtenByUs.set(norm, readFileSync(join(repo.root, norm), "utf8"))
    } catch {
      writtenByUs.delete(norm)
    }
  }
  const cfg = readConfig(repo.root, folder)
  const gameRe = cfg?.game_code ? new RegExp(cfg.game_code) : undefined
  const plansDir = cfg?.plans?.folder
  const trackedSources = new Set([
    ...Object.values(cfg?.owned ?? {}).flatMap((g) => g.from.map((s) => s.file)),
    ...(cfg?.numbers ?? []).map((s) => s.file),
    ...(cfg?.roadmap ? [cfg.roadmap] : []),
  ])
  const isRelevant = (rel: string): boolean => {
    const norm = rel.replaceAll("\\", "/").replace(/^\.\//, "")
    const top = norm.split("/")[0] ?? ""
    if (IGNORED_DIRS.has(top)) return false
    if (norm === folder || norm.startsWith(`${folder}/`)) return true
    if (plansDir && (norm === plansDir || norm.startsWith(`${plansDir}/`))) return true
    if (trackedSources.has(norm)) return true
    if (gameRe && gameRe.test(norm)) return true
    return false
  }
  const flushWatch = () => {
    clearTimeout(watchTimer)
    watchTimer = setTimeout(() => {
      const files = [...pendingPaths]
      const gitChanged = pendingGit
      pendingPaths = new Set()
      pendingGit = false
      cache.clear()
      if (files.length > 0) options.onFilesChanged?.(files)
      broadcast("overview", { reason: gitChanged && files.length === 0 ? "git" : "files", files })
    }, 180)
  }
  const scheduleOverviewRefresh = (rel?: string) => {
    if (rel !== undefined) {
      const norm = rel.replaceAll("\\", "/").replace(/^\.\//, "")
      if (!isRelevant(norm)) return
      const full = join(repo.root, norm)
      try {
        // Windows reports the parent directory itself whenever a file is created inside it; ignore directories.
        if (statSync(full).isDirectory()) return
      } catch {
        // File may have been deleted — let it through below.
      }
      const expected = writtenByUs.get(norm)
      if (expected !== undefined) {
        try {
          if (readFileSync(full, "utf8") === expected) return
          writtenByUs.delete(norm)
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code
          if (code === "EBUSY" || code === "EACCES" || code === "EPERM") return
          writtenByUs.delete(norm)
        }
      }
      pendingPaths.add(norm)
    }
    flushWatch()
  }
  const scheduleGitRefresh = () => {
    pendingGit = true
    flushWatch()
  }

  let recursiveOk = false
  try {
    const w = watch(repo.root, { recursive: true }, (_ev, name) => {
      if (name) scheduleOverviewRefresh(String(name))
    })
    w.on("error", () => {})
    watchers.push(w)
    recursiveOk = true
  } catch {
    recursiveOk = false
  }
  if (!recursiveOk) {
    const dirs = new Set<string>([folder])
    if (plansDir) dirs.add(plansDir)
    for (const f of trackedSources) {
      const d = dirname(f)
      if (d && d !== ".") dirs.add(d)
    }
    for (const relDir of dirs) {
      const full = join(repo.root, relDir)
      if (!existsSync(full)) continue
      try {
        const w = watch(full, (_ev, name) => scheduleOverviewRefresh(name ? `${relDir}/${String(name)}` : undefined))
        w.on("error", () => {})
        watchers.push(w)
      } catch {
        // ignore unsupported dirs
      }
    }
  }

  // Watch git HEAD, index, packed-refs, and refs so commits and branch switches refresh automatically.
  const GIT_META_FILES = new Set(["HEAD", "index", "packed-refs", "MERGE_HEAD", "REBASE_HEAD"])
  const watchGitMeta = (dir: string, allowed: ReadonlySet<string>) => {
    if (!existsSync(dir)) return
    try {
      const w = watch(dir, (_ev, name) => {
        if (!name) return
        const base = String(name).replaceAll("\\", "/")
        if (allowed.has(base)) scheduleGitRefresh()
      })
      w.on("error", () => {})
      watchers.push(w)
    } catch {
      // ignore unsupported dirs
    }
  }
  watchGitMeta(gitDir, GIT_META_FILES)
  if (gitCommonDir !== gitDir) watchGitMeta(gitCommonDir, new Set(["packed-refs"]))
  const refsDir = join(gitCommonDir, "refs")
  if (existsSync(refsDir)) {
    let refsRecursive = false
    try {
      const w = watch(refsDir, { recursive: true }, (_ev, name) => {
        if (!name || String(name).endsWith(".lock")) return
        scheduleGitRefresh()
      })
      w.on("error", () => {})
      watchers.push(w)
      refsRecursive = true
    } catch {
      refsRecursive = false
    }
    if (!refsRecursive) {
      for (const sub of ["heads", "remotes"]) {
        const full = join(refsDir, sub)
        if (!existsSync(full)) continue
        try {
          const w = watch(full, (_ev, name) => {
            if (name && String(name).endsWith(".lock")) return
            scheduleGitRefresh()
          })
          w.on("error", () => {})
          watchers.push(w)
        } catch {
          // ignore unsupported dirs
        }
      }
    }
  }

  // ── HTTP Server ──────────────────────────────────────────────────────────────────────────────────────────────────
  let boundUrl = ""

  const server: HttpServer = createServer(async (req, res) => {
    if (!guardLocalhost(req, res, say)) return
    const parsedUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? host}`)
    const path = parsedUrl.pathname
    const method = (req.method ?? "GET").toUpperCase()

    try {
      if (options.extraRoute) {
        const handled = await options.extraRoute(req, res, {
          path,
          method,
          url: parsedUrl,
          readJson: () => readJsonBody(req),
          sendJson: (status, body) => sendJson(res, status, body),
          buildOverview,
          broadcast,
          clearCache: () => cache.clear(),
          noteWritten,
        })
        if (handled) return
      }

      if (method === "GET" && path === "/favicon.ico") {
        res.writeHead(204)
        res.end()
        return
      }

      if (method === "GET" && path === "/") {
        const source = parsedUrl.searchParams.get("source") === "main" ? "main" : "local"
        const overview = buildOverview(source)
        const boot: LiveBootstrap = {
          source,
          branch: repo.branch(),
          folder,
          ...(options.extraBootstrap ? options.extraBootstrap(boundUrl) : {}),
        }
        const pageHtml = html(overview, boot)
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
        res.write(`event: ready\ndata: ${JSON.stringify({ url: boundUrl })}\n\n`)
        sseClients.add(res)
        req.on("close", () => sseClients.delete(res))
        return
      }

      // ── Direct safe owner file edits ─────────────────────────────────────────────────────────────────────────────
      if (method === "POST" && path === "/api/edit/agreed") {
        const body = await readJsonBody(req)
        const id = String(body["id"] ?? "")
        const date = body["date"] === null ? null : String(body["date"] ?? "")
        const resEdit = setMechanicAgreed(repo.root, folder, id, date)
        noteWritten(resEdit.file)
        options.onOwnerEdit?.("agreed", { file: resEdit.file, note: id, agreed: date })
        cache.clear()
        const overview = buildOverview("local")
        broadcast("overview", { reason: "agreed", note: id })
        sendJson(res, 200, { ...resEdit, overview })
        return
      }

      if (method === "POST" && path === "/api/edit/roadmap") {
        const body = await readJsonBody(req)
        const order = Array.isArray(body["order"]) ? body["order"].map(Number) : []
        const expectedHash = typeof body["expectedHash"] === "string" ? body["expectedHash"] : undefined
        try {
          const resEdit = reorderRoadmap(repo.root, folder, order, expectedHash)
          noteWritten(resEdit.file)
          options.onOwnerEdit?.("roadmap", { file: resEdit.file })
          cache.clear()
          const overview = buildOverview("local")
          broadcast("overview", { reason: "roadmap" })
          sendJson(res, 200, { ...resEdit, overview })
        } catch (e) {
          const err = e as Error & { status?: number }
          if (err.status === 409) {
            cache.clear()
            sendJson(res, 409, { error: err.message, overview: buildOverview("local") })
            return
          }
          throw e
        }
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
        noteWritten(resEdit.file)
        options.onOwnerEdit?.("idea", { file: resEdit.file, note: resEdit.id })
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

  return {
    url: boundUrl,
    port,
    repo,
    broadcast,
    refresh,
    async close() {
      clearInterval(keepalive)
      clearTimeout(watchTimer)
      for (const w of watchers) w.close()
      for (const res of sseClients) {
        try {
          res.end()
        } catch {
          // ignore
        }
      }
      sseClients.clear()
      await new Promise<void>((ok) => server.close(() => ok()))
    },
  }
}
