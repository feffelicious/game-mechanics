/**
 * The page: what is shown, what a click does, and how it is drawn. `overview/html.ts` puts this file and those it imports
 * side by side in one script, so a name may stand at the top of only one of them.
 */
import type { Overview } from "../overview/types.ts"
import { h, patch, type Drawn } from "./dom.ts"
import {
  backupOf,
  cardField,
  countsOf,
  draftsToRead,
  editKey,
  fieldKey,
  panelWith,
  parcelKey,
  parcelText,
  waiting,
  workbenchBadge,
} from "./drafts.ts"
import { inState, search } from "./find.ts"
import { areaName, layOut, paintOf, side, type Layout } from "./map.ts"
import {
  changedIn,
  changeOf,
  comparedOf,
  lookOf,
  MUCH_,
  shareOf,
  stepOf,
  tagOf,
  whereabouts,
  type Act,
  type Deed,
  type Field,
  type Group,
  type Pair,
  type Panel,
  type Parcel,
  type Row,
  type Said,
  type Shown,
  type View,
  type WorkbenchState,
} from "./panels.ts"
import { composeTaskPrompt, fatesOf, storeOf, talkFrom, taskTitleOf, type ClientTask, type Remark, type Talk } from "./talk.ts"
import {
  boardOf,
  heldOf,
  isLegible,
  isPhone,
  linesThatFit,
  linksOf,
  threadsOf,
  tipSpot,
  wallOf,
  within,
  type Held,
  type Place,
  type Room,
  type Wall,
} from "./wall.ts"
import { brief, clock, day, firstSentence, hasGap, LITS, missing, percent, some, type Bit, type Go, type Lit } from "./words.ts"

type LiveConfig = { mcpUrl: string; source: "main" | "local"; branch: string; folder: string }
type WorkState = Omit<WorkbenchState, "picked"> & { picked: Set<string> }
type Look = { view: View; pair?: Pair | undefined; after: boolean; q: string; lit?: Lit | undefined }
type Page = Look & {
  past: Look[]
  all: boolean
  clean: boolean
  folds: Set<NonNullable<Group["fold"]>>
  /** The note the keyboard is at, and the state it is at in the key. */
  at?: string
  keyAt: Lit
  /** How far the wall is zoomed and moved. */
  z: number
  x: number
  y: number
  /** The note pointed at, the one a list's row points at, and the pile that is spread out. */
  over?: string | undefined
  ring?: string | undefined
  fan?: string | undefined
  /** Whether every link is drawn. */
  web: boolean
  /** Whether the notes have landed. Lines and the card wait for that. */
  calm: boolean
  dragged: boolean
  /** As measured: the header, and the words on the card. */
  top: number
  tall: number
  /** The fields for comments that were opened, and what was copied last. */
  writing: Set<string>
  copied?: { what: string; ok: boolean } | undefined
  restored?: string | undefined
  restoreWords: string
  work: WorkState
}

const LOOKS_KEPT = 20
const DAY = 86_400_000
/** How long the notes fly (page.css), and a little more. */
const FLIGHT = 440
const TIP = 300
/** The size of a note's name, and the smallest that any text on the page may be. */
const NAME_SIZE = 13
const SMALLEST = 12
/** The longest comment that can be typed. */
const MOST_LETTERS = 10_000

/** Today, by the reader's own clock. */
const today = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`

/** @param storage where the comments are kept. The browser may refuse to hand it over, and everything works without */
export function start(storage: () => Storage | undefined = () => localStorage) {
  let P = JSON.parse(document.getElementById("data")!.textContent!) as Overview
  const liveEl = document.getElementById("live")
  let liveCfg: LiveConfig | undefined
  if (liveEl?.textContent) {
    try {
      liveCfg = JSON.parse(liveEl.textContent) as LiveConfig
    } catch {
      liveCfg = undefined
    }
  }
  const app = document.getElementById("app")!
  const page: Page = {
    ...opening(P, location.hash),
    past: [],
    all: false,
    clean: false,
    folds: new Set(),
    keyAt: "live",
    z: 1,
    x: 0,
    y: 0,
    web: false,
    calm: true,
    dragged: false,
    top: 58,
    tall: 0,
    writing: new Set(),
    restoreWords: "",
    work: {
      ...(liveCfg ? { live: { ...liveCfg, connected: false } } : {}),
      tasks: [],
      picked: new Set<string>(),
      intent: "plan",
      delivery: liveCfg ? "direct" : "draft-pr",
      instructions: "",
      replies: {},
      idea: { name: "", area: Object.keys(P.areas)[0] ?? "", desc: "" },
    },
  }
  const store = storeOf(P.project, storage)
  let talkTimer: ReturnType<typeof setTimeout> | undefined
  const scheduleTalkSync = () => {
    if (!page.work.live || typeof fetch !== "function") return
    clearTimeout(talkTimer)
    talkTimer = setTimeout(() => {
      if (!app.isConnected) return
      void fetch("/api/talk", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(store.talk),
      }).catch(() => {})
    }, 250)
  }
  const rawChange = store.change
  store.change = (fn) => {
    rawChange(fn)
    scheduleTalkSync()
  }
  let wallAt = 0
  let landing: ReturnType<typeof setTimeout> | undefined
  let pointing: ReturnType<typeof setTimeout> | undefined
  /** Where the pointer went down, while it may be dragging. */
  let grip: { x: number; y: number; fromX: number; fromY: number } | undefined
  const pointers = new Map<number, { x: number; y: number }>()
  let pinch: { dist: number; z: number; midX: number; midY: number } | undefined
  let moved = false
  const layouts = new Map<string, Layout>()
  const walls = new Map<string, Wall>()
  const wallLinks = new WeakMap<Wall, WeakMap<Layout, ReturnType<typeof linksOf>>>()
  const nameOf = (area: string) => areaName(P, area)
  function linksFor(g: Layout, w: Wall) {
    let byLayout = wallLinks.get(w)
    if (!byLayout) wallLinks.set(w, (byLayout = new WeakMap()))
    let found = byLayout.get(g)
    if (!found) byLayout.set(g, (found = linksOf(g, w)))
    return found
  }

  // ── Live workbench sync (only active when served by `mechanics serve`) ────────────────────────────────────────────
  function applyOverview(next: Overview) {
    P = next
    layouts.clear()
    walls.clear()
    if (page.work.live) {
      page.work.live.source = next.source ?? page.work.live.source
      if (next.local?.branch) page.work.live.branch = next.local.branch
    }
    if (page.work.idea.area === "" || !(page.work.idea.area in P.areas)) {
      page.work.idea.area = Object.keys(P.areas)[0] ?? ""
    }
    if (page.view.k === "mech" && !layout().M[page.view.id]) page.view = { k: "wall" }
    if (page.pair && "local" in page.pair && !P.local) {
      page.pair = undefined
      if (page.view.k === "cmp") page.view = { k: "wall" }
    }
    if (app.isConnected) draw()
  }
  async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
    const headers: Record<string, string> = {
      ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    }
    const res = await fetch(url, { ...init, ...(Object.keys(headers).length > 0 ? { headers } : {}) })
    const body = (await res.json().catch(() => ({}))) as T & { error?: string | { message?: string } }
    if (!res.ok) {
      const msg = typeof body.error === "string" ? body.error : body.error?.message
      throw new Error(msg ?? `Request failed (${res.status}).`)
    }
    return body
  }
  async function fetchTasks(hydrateTalk = false) {
    if (!page.work.live || typeof fetch !== "function" || !app.isConnected) return
    try {
      const data = await apiJson<{ tasks: ClientTask[]; talk?: unknown }>("/api/tasks")
      if (!app.isConnected) return
      page.work.tasks = data.tasks ?? []
      if (hydrateTalk && data.talk && store.talk.remarks.length === 0 && Object.keys(store.talk.agreed).length === 0) {
        const incoming = talkFrom(JSON.stringify(data.talk))
        if (incoming.remarks.length > 0 || Object.keys(incoming.agreed).length > 0) {
          rawChange((talk) => {
            talk.remarks.push(...incoming.remarks)
            Object.assign(talk.agreed, incoming.agreed)
          })
        }
      }
      draw()
    } catch {
      // keep current state on transient poll failures
    }
  }
  async function fetchOverview(source: "main" | "local") {
    if (!page.work.live || typeof fetch !== "function" || !app.isConnected) return
    try {
      const next = await apiJson<Overview>(`/api/overview?source=${encodeURIComponent(source)}`)
      if (!app.isConnected) return
      page.work.error = undefined
      applyOverview(next)
    } catch (e) {
      if (!app.isConnected) return
      page.work.error = (e as Error).message
      draw()
    }
  }
  async function refreshLive(fetchRemote = true) {
    if (!page.work.live || typeof fetch !== "function" || !app.isConnected) return
    page.work.busy = "refresh"
    page.work.error = undefined
    draw()
    try {
      const next = await apiJson<Overview>("/api/refresh", {
        method: "POST",
        body: JSON.stringify({ source: page.work.live.source, fetch: fetchRemote }),
      })
      if (!app.isConnected) return
      page.work.busy = undefined
      applyOverview(next)
    } catch (e) {
      if (!app.isConnected) return
      page.work.busy = undefined
      page.work.error = (e as Error).message
      draw()
    }
  }

  // ── What is shown ─────────────────────────────────────────────────────────────────────────────────────────────────
  function layout(after = page.after): Layout {
    const key = page.pair ? `${JSON.stringify(page.pair)}${after}` : ""
    let g = layouts.get(key)
    if (!g) layouts.set(key, (g = layOut(P, comparedOf(P, page.pair), after)))
    return g
  }
  /** Whether a list stands beside the wall. A note that is picked up takes the whole width: its card is the list. */
  const listed = () => page.view.k !== "wall" && page.view.k !== "mech"
  const held = () => (page.view.k === "mech" && layout().M[page.view.id] ? page.view.id : undefined)
  const room = (): Room => ({ w: innerWidth, h: innerHeight, top: page.top, listed: listed() })
  const phone = () => isPhone(room())
  function wall(): Wall {
    const r = room()
    const key = JSON.stringify([page.pair ?? 0, r.w, isPhone(r) ? 0 : [r.h, r.top, r.listed]])
    let w = walls.get(key)
    if (!w) {
      if (walls.size > 40) walls.clear()
      walls.set(key, (w = wallOf(layout(), nameOf, r)))
    }
    return w
  }
  const around = (id: string): Held => heldOf(layout(), id, room(), page.tall, page.fan)

  // ── Moving about ──────────────────────────────────────────────────────────────────────────────────────────────────
  const look = (): Look => ({ view: page.view, pair: page.pair, after: page.after, q: page.q, lit: page.lit })
  const kept = () => [...page.past, look()].slice(-LOOKS_KEPT)
  const go = (next: Partial<Look>) => set({ past: kept(), ...next })
  const start_ = (next: Partial<Look>) => set({ past: [], q: "", lit: undefined, ...next })
  const samePair = (a?: Pair, b?: Pair) => JSON.stringify(a) === JSON.stringify(b)
  /** The notes picked up one after another, before the one in hand. */
  const trail = (): Look[] => {
    if (page.view.k !== "mech") return []
    let from = page.past.length
    while (page.past[from - 1]?.view.k === "mech") from--
    return page.past.slice(from)
  }
  /** Back to one of the looks before this one. */
  const backTo = (k: number) => {
    const to: Look = page.past[k] ?? { view: { k: page.pair ? "cmp" : "wall" }, pair: page.pair, after: page.after, q: "", lit: undefined }
    if (page.view.k === "mech") page.at = page.view.id
    set({ ...to, past: page.past.slice(0, Math.max(0, k)), after: samePair(to.pair, page.pair) ? page.after : to.after })
  }
  const back = () => backTo(page.past.length - 1)
  const shut = () => start_({ view: { k: "wall" } })
  const follow = (to: Go) => {
    if ("all" in to) {
      page.all = true
      draw()
    } else if ("clean" in to) {
      page.clean = to.clean
      draw()
    } else if ("clearLit" in to) {
      set({ lit: undefined, view: { k: page.q.trim().length > 1 ? "results" : page.pair ? "cmp" : "wall" } })
    } else if ("mech" in to) {
      if (page.view.k === "mech" && page.view.id === to.mech) return
      const been = trail().findIndex((l) => l.view.k === "mech" && l.view.id === to.mech)
      page.at = to.mech
      if (been >= 0) backTo(page.past.length - trail().length + been)
      else go({ view: { k: "mech", id: to.mech } })
    } else if ("plan" in to) go({ view: { k: "plan", path: to.plan } })
    else if ("work" in to) go({ view: { k: "work" } })
    else if ("local" in to) go({ view: { k: "cmp" }, pair: { local: true }, after: true, q: "", lit: undefined })
    else if ("talk" in to) go({ view: { k: "talk" } })
    else go({ view: { k: "cmp" }, pair: to, after: true, q: "", lit: undefined })
  }

  function set(next: Partial<Look & Pick<Page, "past">>, fromPop = false) {
    const [was, pair] = [page.view, page.pair]
    const shape = () => JSON.stringify([held(), listed(), page.pair])
    const before = shape()
    if (was.k === "wall") wallAt = scrollY
    Object.assign(page, next, { all: false })
    if (was !== page.view) {
      page.folds.clear()
      Object.assign(page, { fan: undefined, ring: undefined, over: undefined, copied: undefined, restored: undefined })
    }
    if (before !== shape()) fly()
    // Whoever reads only the new text does so for all of one comparison, and starts the next with what changed.
    if (!samePair(pair, page.pair)) page.clean = false
    if (!fromPop) {
      try {
        const pushes =
          !(was.k === "results" && page.view.k === "results") &&
          (was.k !== page.view.k ||
            (was.k === "mech" && page.view.k === "mech" && was.id !== page.view.id) ||
            (was.k === "plan" && page.view.k === "plan" && was.path !== page.view.path) ||
            !samePair(pair, page.pair))
        const nextHash = hashOf(page) || location.pathname + location.search
        if (pushes) history.pushState(null, "", nextHash)
        else history.replaceState(null, "", nextHash)
      } catch {
        // Some browsers refuse this for a file. Only a reload loses its place then.
      }
    }
    draw()
    if (was === page.view) return
    // On a phone the page itself scrolls: each list starts at its top, and the wall comes back where it was left.
    if (phone()) scrollTo(0, page.view.k === "wall" ? wallAt : 0)
    for (const el of app.querySelectorAll(".panel, .card")) if (page.view.k !== "results" || was.k !== "results") el.scrollTop = 0
    keepFocus(was)
  }

  /** The notes go to new places. Lines wait until they have landed. */
  function fly() {
    clearTimeout(landing)
    clearTimeout(pointing)
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return void (page.calm = true)
    page.calm = false
    landing = setTimeout(() => {
      page.calm = true
      if (app.isConnected) draw()
    }, FLIGHT)
  }

  const one = (selector: string) => app.querySelector<HTMLElement>(selector)
  const noteOf = (id: string) => app.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
  const isShown = (el: HTMLElement | null | undefined): el is HTMLElement => !!el && el.isConnected && el.offsetParent !== null

  /** What had the focus can leave the page with the view: hand it on, never drop it. */
  function keepFocus(was: View) {
    const at = document.activeElement as HTMLElement | null
    const lost = !at || at === document.body || !isShown(at)
    const note = page.at !== undefined ? noteOf(page.at) : null
    const to =
      page.view.k === "mech"
        ? one("#head")
        : was.k === "mech" && isShown(note) && (lost || !at.closest(".top"))
          ? note
          : !lost
            ? undefined
            : page.view.k === "wall"
              ? (note ?? one(".n[tabindex='0']"))
              : one("#head")
    // Not scrolled to: it may still be flying, and the page is already where it should be.
    to?.focus({ preventScroll: true })
  }

  // ── Comments ──────────────────────────────────────────────────────────────────────────────────────────────────────
  /** What was begun in a field takes the place of what it changes, or becomes a comment. */
  const settled = (talk: Talk, field: Pick<Field, "key" | "to" | "edit">, words: string) => {
    delete talk.begun[field.key]
    const old = field.edit !== undefined ? talk.remarks.find((o) => o.id === field.edit && o.sent === undefined) : undefined
    if (old) return void (old.words = words)
    const { note, name, pull, draft, ask, out } = field.to
    const to = Object.fromEntries(Object.entries({ note, name, pull, draft, ask, out }).filter(([, v]) => v !== undefined))
    // One answer to a question, and one wish to leave a thing out.
    if (ask !== undefined || out !== undefined)
      talk.remarks = talk.remarks.filter(
        (o) => o.sent !== undefined || o.pull !== pull || o.ask !== ask || o.out !== out || o.note !== note,
      )
    talk.remarks.push({ ...to, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`, words } as Remark)
    // Whoever has more to say doesn't agree yet.
    if (draft && pull !== undefined) delete talk.agreed[pull]
  }
  const textOf = (what: Parcel) => parcelText(P, store.talk, what, today())
  const fieldAt = (key: string) =>
    [...app.querySelectorAll<HTMLTextAreaElement>("textarea")].find((t) => t.dataset["key"] === key && !t.closest(".hid"))
  function write(key: string) {
    const field = fieldAt(key)
    field?.focus()
    field?.setSelectionRange(field.value.length, field.value.length)
  }
  /** Scroll so that something is as high in its window as it was. */
  function hold(el: HTMLElement, top: number) {
    const by = el.getBoundingClientRect().top - top
    const scroller = el.closest(".panel, .card")
    if (phone()) scrollBy(0, by)
    else if (scroller && by !== 0) scroller.scrollTop += by
  }
  /**
   * Draw what a press did, where it was pressed: what comes above it doesn't push it away, and when the button is gone the
   * focus goes to what it was about.
   */
  function redraw(pressed?: HTMLElement) {
    const about: HTMLElement[] = []
    for (let el = pressed?.closest(".g"); el; el = el.previousElementSibling)
      if ((el as HTMLElement).dataset["g"]) about.push(el as HTMLElement)
    const marks = [pressed, ...about].filter((el) => !!el).map((el) => [el, el.getBoundingClientRect().top] as const)
    draw()
    const mark = marks.find(([el]) => el.isConnected)
    if (mark) hold(...mark)
    const at = document.activeElement as HTMLElement | null
    if (at && at !== document.body && at.isConnected) return
    // Safari gives a button that is clicked no focus. It is still the place to go on from.
    if (pressed?.isConnected && !pressed.closest(".hid")) return pressed.focus({ preventScroll: true })
    const near = about.find((el) => el.isConnected)?.querySelector<HTMLElement>("button, textarea, h3[tabindex]")
    ;(near ?? one(".card .say textarea") ?? one("#head"))?.focus({ preventScroll: true })
  }
  /** What there is to do once a draft is read, which stands under it. */
  const nextStep = () => one("[data-g=next]")
  /** The list became the next step: from its top, or where that step is when it stands under what was read. */
  function anew() {
    const top = nextStep()?.getBoundingClientRect().top
    draw()
    const next = nextStep()
    if (next && top !== undefined) {
      hold(next, top)
      const at = next.querySelector<HTMLElement>("h3[tabindex]") ?? next.querySelector<HTMLElement>("button")
      at?.focus({ preventScroll: true })
      // All of it, and its heading at least when it is taller than the window.
      for (const el of [next, at]) el?.scrollIntoView({ block: "nearest" })
      return
    }
    if (phone()) scrollTo(0, 0)
    for (const el of app.querySelectorAll(".panel")) el.scrollTop = 0
    one("#head")?.focus({ preventScroll: phone() })
  }
  function workInput() {
    const { unsent } = waiting({
      P,
      g: layout(),
      after: page.after,
      all: page.all,
      q: page.q,
      talk: { talk: store.talk, kept: store.kept, writing: page.writing },
    })
    const notes = [...page.work.picked].filter((id) => id in P.mechanics)
    const pull = page.work.pull ?? (page.pair && "change" in page.pair ? page.pair.change : undefined)
    return {
      intent: page.work.intent,
      delivery: page.work.delivery,
      notes,
      instructions: page.work.instructions,
      remarks: unsent,
      ...(pull !== undefined ? { pull } : {}),
      ...(page.work.plan !== undefined ? { plan: page.work.plan } : {}),
    }
  }
  async function sendWorkTask() {
    if (!page.work.live) return copyWorkTask()
    const input = workInput()
    const prompt = composeTaskPrompt(P, input)
    if (
      input.notes.length === 0 &&
      input.instructions.trim() === "" &&
      input.remarks.length === 0 &&
      input.pull === undefined &&
      input.plan === undefined
    ) {
      page.work.error = "Pick a mechanic or write instructions before sending."
      return draw()
    }
    page.work.busy = "send"
    page.work.error = undefined
    page.work.notice = undefined
    draw()
    try {
      await apiJson("/api/tasks", {
        method: "POST",
        body: JSON.stringify({
          intent: input.intent,
          delivery: input.delivery,
          title: taskTitleOf(P, input),
          notes: input.notes,
          ...(input.pull !== undefined ? { pull: input.pull } : {}),
          items: input.remarks.map((r) => ({
            ...(r.note !== undefined ? { note: r.note } : {}),
            ...(r.name !== undefined ? { name: r.name } : {}),
            words: r.words,
          })),
          prompt,
        }),
      })
      if (input.remarks.length > 0) {
        const ids = new Set(input.remarks.map((r) => r.id))
        store.change((talk) => {
          for (const r of talk.remarks) if (ids.has(r.id)) r.sent ??= today()
        })
      }
      page.work.instructions = ""
      page.work.picked.clear()
      page.work.plan = undefined
      page.work.pull = undefined
      page.work.busy = undefined
      page.work.notice = "Task sent to connected agents."
      await fetchTasks(false)
    } catch (e) {
      page.work.busy = undefined
      page.work.error = (e as Error).message
      draw()
    }
  }
  function copyWorkTask() {
    const input = workInput()
    const prompt = composeTaskPrompt(P, input)
    copyText(prompt, (ok) => {
      if (ok && input.remarks.length > 0) {
        const ids = new Set(input.remarks.map((r) => r.id))
        store.change((talk) => {
          for (const r of talk.remarks) if (ids.has(r.id)) r.sent ??= today()
        })
      }
      page.work.copiedKey = ok ? "task" : undefined
      page.work.error = undefined
      page.work.notice = ok ? undefined : "This browser wouldn’t copy it. Select the text below."
      if (!ok) page.folds.add("task")
      draw()
    })
  }
  async function submitTaskAnswer(taskId: string, questionId: string, answer: string) {
    if (!page.work.live || answer.trim() === "") return
    page.work.error = undefined
    try {
      await apiJson(`/api/tasks/${encodeURIComponent(taskId)}/answer`, {
        method: "POST",
        body: JSON.stringify({ questionId, answer: answer.trim() }),
      })
      delete page.work.replies[`q:${questionId}`]
      await fetchTasks(false)
    } catch (e) {
      page.work.error = (e as Error).message
      draw()
    }
  }
  async function submitTaskFeedback(taskId: string, message: string, opts: { cancel?: boolean } = {}) {
    if (!page.work.live) return
    const text = message.trim()
    if (!opts.cancel && text === "") return
    page.work.error = undefined
    try {
      await apiJson(`/api/tasks/${encodeURIComponent(taskId)}/feedback`, {
        method: "POST",
        body: JSON.stringify({ message: text || "Cancelled by owner.", ...(opts.cancel ? { cancel: true } : {}) }),
      })
      delete page.work.replies[taskId]
      await fetchTasks(false)
    } catch (e) {
      page.work.error = (e as Error).message
      draw()
    }
  }

  function add(field: Field) {
    if (field.key === "work:instructions") {
      if (page.work.live) void sendWorkTask()
      else copyWorkTask()
      return
    }
    if (field.key.startsWith("reply:")) {
      const taskId = field.key.slice(6)
      const text = (page.work.replies[taskId] ?? "").trim()
      if (text === "") return write(field.key)
      void submitTaskFeedback(taskId, text)
      return
    }
    if (field.key.startsWith("qans:")) {
      const [, taskId = "", qId = ""] = field.key.split(":")
      const text = (page.work.replies[`q:${qId}`] ?? "").trim()
      if (text === "") return write(field.key)
      void submitTaskAnswer(taskId, qId, text)
      return
    }
    if (field.key === "restore") {
      const rawText = page.restoreWords.trim()
      if (rawText === "") return write(field.key)
      let parsed: unknown
      try {
        parsed = JSON.parse(rawText)
      } catch {
        parsed = undefined
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const meta = parsed as Record<string, unknown>
        if (typeof meta["project"] === "string" && meta["project"] !== P.project) {
          const other = typeof meta["title"] === "string" && meta["title"].trim() !== "" ? meta["title"].trim() : undefined
          page.restored = other ? `That backup is for ${other}, not ${P.title}.` : "That backup is for another project."
          return redraw(fieldAt(field.key))
        }
      }
      const incoming = talkFrom(rawText)
      const hasAgreed = Object.keys(incoming.agreed).length > 0
      if (incoming.remarks.length === 0 && !hasAgreed) {
        page.restored = "No valid backup comments found."
        return redraw(fieldAt(field.key))
      }
      let addedComments = 0
      let addedAgreed = 0
      store.change((talk) => {
        const seen = new Set(talk.remarks.map((r) => r.id))
        for (const r of incoming.remarks) {
          if (seen.has(r.id)) continue
          seen.add(r.id)
          talk.remarks.push(r)
          addedComments++
        }
        for (const [k, d] of Object.entries(incoming.agreed)) {
          if (talk.agreed[k] !== undefined) continue
          talk.agreed[k] = d
          addedAgreed++
        }
      })
      page.restoreWords = ""
      page.restored =
        addedComments > 0 && addedAgreed > 0
          ? `Restored ${some(addedComments, "comment", "comments")} and ${some(addedAgreed, "agreement", "agreements")}.`
          : addedComments > 0
            ? `Restored ${some(addedComments, "comment", "comments")}.`
            : addedAgreed > 0
              ? `Restored ${some(addedAgreed, "agreement", "agreements")}.`
              : "Everything in that backup is already here."
      return redraw(fieldAt(field.key))
    }
    const words = (store.talk.begun[field.key]?.words ?? field.words).trim()
    if (words === "") return write(field.key)
    store.change((talk) => settled(talk, field, words))
    page.writing.delete(field.key)
    page.copied = undefined
    redraw(fieldAt(field.key))
    if (field.edit !== undefined) focusSaid(field.edit)
  }
  const focusSaid = (id: string) =>
    app
      .querySelector<HTMLElement>(`:not(.hid) > .groups [data-r="${CSS.escape(id)}"] button, .panel [data-r="${CSS.escape(id)}"] button`)
      ?.focus()
  function type(field: Field, words: string) {
    if (field.key === "work:instructions") {
      page.work.instructions = words
      page.work.error = undefined
      page.work.notice = undefined
      return draw()
    }
    if (field.key.startsWith("reply:")) {
      page.work.replies[field.key.slice(6)] = words
      return draw()
    }
    if (field.key.startsWith("qans:")) {
      const qId = field.key.split(":")[2] ?? ""
      page.work.replies[`q:${qId}`] = words
      return draw()
    }
    if (field.key === "restore") {
      page.restoreWords = words
      page.restored = undefined
      return draw()
    }
    if (field.edit !== undefined || field.closes) page.writing.add(field.key)
    store.change((talk) => {
      if (words.trim() === "") delete talk.begun[field.key]
      else talk.begun[field.key] = { ...field.to, words, ...(field.edit !== undefined ? { edit: field.edit } : {}) }
    })
    draw()
  }
  function copyText(words: string, done: (ok: boolean) => void) {
    const byHand = () => {
      const from = document.activeElement as HTMLElement | null
      const field = document.createElement("textarea")
      field.value = words
      field.style.cssText = "position:fixed;top:0;opacity:0"
      document.body.appendChild(field)
      field.select()
      let ok = false
      try {
        ok = document.execCommand("copy")
      } catch {
        ok = false
      }
      field.remove()
      from?.focus({ preventScroll: true })
      done(ok)
    }
    let asked: Promise<void> | undefined
    try {
      asked = navigator.clipboard?.writeText(words)
    } catch {
      asked = undefined
    }
    if (asked) asked.then(() => done(true), byHand)
    else byHand()
  }
  function copied(what: Parcel, ok: boolean) {
    if (ok)
      store.change((talk) => {
        if ("agree" in what) talk.agreed[what.agree] ??= today()
        else for (const r of talk.remarks) if (what.ids.includes(r.id)) r.sent ??= today()
      })
    page.copied = { what: parcelKey(what), ok }
    if (ok) return anew()
    // Those that were sent before have a text of their own, beside that of the ones that weren't.
    const isAgain = "ids" in what && store.talk.remarks.every((r) => !what.ids.includes(r.id) || r.sent !== undefined)
    page.folds.delete("task")
    page.folds.delete("again")
    page.folds.add(isAgain ? "again" : "task")
    draw()
    const text = one(".task")
    if (!text) return
    // What is said over the text, that the browser refused, is to be seen too.
    const said = isAgain ? text.closest(".g") : nextStep()
    text.focus({ preventScroll: !!said })
    said?.scrollIntoView({ block: "start" })
    getSelection()?.selectAllChildren(text)
  }
  function copy(what: Parcel) {
    // A change that was typed and not saved is what its writer means.
    if ("ids" in what && what.ids.some((id) => store.talk.begun[editKey(id)]))
      store.change((talk) => {
        for (const id of what.ids) {
          const begun = talk.begun[editKey(id)]
          if (begun) settled(talk, { key: editKey(id), to: begun, edit: id }, begun.words.trim())
          page.writing.delete(editKey(id))
        }
      })
    copyText(textOf(what), (ok) => copied(what, ok))
  }
  function act(deed: Deed, pressed: HTMLElement) {
    if (deed.do === "togglePick") {
      if (page.work.picked.has(deed.id)) page.work.picked.delete(deed.id)
      else page.work.picked.add(deed.id)
      page.work.copiedKey = undefined
      return redraw(pressed)
    }
    if (deed.do === "clearPicked") {
      page.work.picked.clear()
      page.work.plan = undefined
      page.work.pull = undefined
      page.work.copiedKey = undefined
      return redraw(pressed)
    }
    if (deed.do === "quickTask") {
      page.work.intent = deed.intent
      if (deed.id !== undefined) page.work.picked.add(deed.id)
      if (deed.plan !== undefined) page.work.plan = deed.plan
      if (deed.pull !== undefined) page.work.pull = deed.pull
      page.work.error = undefined
      page.work.notice = undefined
      page.work.copiedKey = undefined
      go({ view: { k: "work" } })
      write("work:instructions")
      return
    }
    if (deed.do === "setIntent") {
      page.work.intent = deed.intent
      page.work.copiedKey = undefined
      return redraw(pressed)
    }
    if (deed.do === "setDelivery") {
      page.work.delivery = deed.delivery
      page.work.copiedKey = undefined
      return redraw(pressed)
    }
    if (deed.do === "sendTask") return void sendWorkTask()
    if (deed.do === "copyTask") return copyWorkTask()
    if (deed.do === "copySnippet") {
      return copyText(deed.text, (ok) => {
        page.work.copiedKey = ok ? deed.key : undefined
        page.work.notice = ok ? undefined : "This browser wouldn’t copy it. Select the command below."
        draw()
      })
    }
    if (deed.do === "answerTask") return void submitTaskAnswer(deed.taskId, deed.questionId, deed.answer)
    if (deed.do === "agreeTask") {
      if (!page.work.live) return
      page.work.error = undefined
      void apiJson(`/api/tasks/${encodeURIComponent(deed.taskId)}/agree`, {
        method: "POST",
        body: JSON.stringify({ on: today() }),
      })
        .then(() => fetchTasks(false))
        .catch((e) => {
          page.work.error = (e as Error).message
          draw()
        })
      return
    }
    if (deed.do === "feedbackTask") {
      return void submitTaskFeedback(deed.taskId, page.work.replies[deed.taskId] ?? "", {
        ...(deed.cancel ? { cancel: true } : {}),
      })
    }
    if (deed.do === "setAgreed") {
      if (!page.work.live) return
      const date = deed.date === "today" ? today() : deed.date
      page.work.error = undefined
      void apiJson<{ overview: Overview }>("/api/edit/agreed", {
        method: "POST",
        body: JSON.stringify({ id: deed.id, date }),
      })
        .then((res) => {
          page.work.notice = date ? `Marked ${P.mechanics[deed.id]?.name ?? deed.id} agreed ${date}.` : `Cleared agreed date.`
          applyOverview(res.overview)
        })
        .catch((e) => {
          page.work.error = (e as Error).message
          draw()
        })
      return
    }
    if (deed.do === "moveRoadmap") {
      if (!page.work.live) return
      const n = P.roadmap.length
      const nextIdx = deed.index + deed.delta
      if (nextIdx < 0 || nextIdx >= n) return
      const order = Array.from({ length: n }, (_, i) => i)
      ;[order[deed.index], order[nextIdx]] = [order[nextIdx]!, order[deed.index]!]
      page.work.error = undefined
      void apiJson<{ overview: Overview }>("/api/edit/roadmap", {
        method: "POST",
        body: JSON.stringify({ order }),
      })
        .then((res) => applyOverview(res.overview))
        .catch((e) => {
          page.work.error = (e as Error).message
          draw()
        })
      return
    }
    if (deed.do === "createIdea") {
      if (!page.work.live) return
      const name = page.work.idea.name.trim()
      const area = page.work.idea.area
      const description = page.work.idea.desc.trim()
      if (!name) {
        page.work.error = "Give the new idea a name."
        return draw()
      }
      page.work.busy = "idea"
      page.work.error = undefined
      page.work.notice = undefined
      draw()
      void apiJson<{ id: string; file: string; overview: Overview }>("/api/edit/idea", {
        method: "POST",
        body: JSON.stringify({ name, area, description }),
      })
        .then((res) => {
          page.work.busy = undefined
          page.work.idea.name = ""
          page.work.idea.desc = ""
          page.folds.delete("idea")
          page.work.notice = `Created ${res.file}.`
          applyOverview(res.overview)
        })
        .catch((e) => {
          page.work.busy = undefined
          page.work.error = (e as Error).message
          draw()
        })
      return
    }
    if (deed.do === "copy") return copy(deed.what)
    if (deed.do === "copyBackup") {
      return copyText(backupOf(P, store.talk), (ok) => {
        page.copied = { what: "backup", ok }
        draw()
      })
    }
    if (deed.do === "copied") return copied(deed.what, true)
    page.copied = undefined
    if (deed.do === "write" || deed.do === "edit") {
      const id = "id" in deed ? deed.id : undefined
      const key = "key" in deed ? deed.key : editKey(deed.id)
      page.writing.add(key)
      const r = store.talk.remarks.find((o) => o.id === id)
      if (r) store.change((talk) => void (talk.begun[key] ??= { ...r, words: r.words, edit: r.id }))
      draw()
      return write(key)
    }
    if (deed.do === "leave") {
      const id = store.talk.begun[deed.key]?.edit ?? (deed.key.startsWith("edit:") ? deed.key.slice(5) : undefined)
      page.writing.delete(deed.key)
      store.change((talk) => void delete talk.begun[deed.key])
      redraw(pressed)
      return id !== undefined ? focusSaid(id) : undefined
    }
    if (deed.do === "say") {
      const { to, words } = deed
      const was = store.talk.remarks.find(
        (o) =>
          o.sent === undefined && o.pull === to.pull && o.ask === to.ask && o.out === to.out && o.note === to.note && o.words === words,
      )
      store.change((talk) => {
        if (was) talk.remarks = talk.remarks.filter((o) => o.id !== was.id)
        else settled(talk, { key: "", to }, words)
      })
      page.writing.delete(fieldKey(to))
      return redraw(pressed)
    }
    if (deed.do === "remove") {
      store.change((talk) => {
        talk.remarks = talk.remarks.filter((o) => o.id !== deed.id)
        delete talk.begun[editKey(deed.id)]
      })
      return redraw(pressed)
    }
    if (deed.do === "clear") {
      const drop = new Set(deed.ids)
      store.change((talk) => {
        talk.remarks = talk.remarks.filter((o) => !drop.has(o.id))
        for (const id of deed.ids) delete talk.begun[editKey(id)]
      })
      return redraw(pressed)
    }
    store.change((talk) => {
      if ("change" in deed) delete talk.agreed[deed.change]
      else if ("ids" in deed)
        for (const r of talk.remarks)
          if (deed.ids.includes(r.id)) {
            delete r.sent
            delete r.answered
          }
    })
    anew()
  }

  // ── Zooming and dragging ──────────────────────────────────────────────────────────────────────────────────────────
  /** The nearest place where the wall fills its window, or stands in the middle of it. */
  function place(z: number, x: number, y: number) {
    const { W, H } = boardOf(room())
    const [w, h] = [wall().W * z, wall().H * z]
    page.z = z
    page.x = w <= W + 1 ? (W - w) / 2 : within(W - w, x, 0)
    page.y = h <= H + 1 ? (z < 1 ? (H - h) / 2 : 0) : within(H - h, y, 0)
  }
  const fitting = () => Math.min(1, boardOf(room()).H / Math.max(1, wall().H))
  function zoom(by: number, px?: number, py?: number) {
    const { W, H } = boardOf(room())
    const asked = within(Math.min(fitting(), 0.6), page.z * by, 3)
    const z = Math.abs(asked - 1) < 0.04 ? 1 : asked
    const [cx, cy, r] = [px ?? W / 2, py ?? H / 2, z / page.z]
    place(z, cx - (cx - page.x) * r, cy - (cy - page.y) * r)
    draw()
  }
  const fit = (z: number) => () => {
    place(z, 0, 0)
    draw()
  }
  /** Move the wall just enough to show a note reached from the keyboard. */
  function reveal(id: string) {
    const [b, { W, H }] = [wall().at[id], boardOf(room())]
    if (!b) return
    const [left, top] = [b.x * page.z + page.x, b.y * page.z + page.y]
    const [right, bottom] = [left + b.w * page.z, top + b.h * page.z]
    place(
      page.z,
      page.x + (left < 20 ? 20 - left : right > W - 20 ? W - 20 - right : 0),
      page.y + (top < 30 ? 30 - top : bottom > H - 10 ? H - 10 - bottom : 0),
    )
  }
  const isFree = () => held() === undefined && !phone()
  const canPan = () => isFree() && (wall().W * page.z > boardOf(room()).W + 1 || wall().H * page.z > boardOf(room()).H + 1)
  /** Whether the notes are too small to hold their names, and only show their colours. */
  const isFar = () => {
    const b = isFree() && page.z < 1 ? wall().at[layout().ids[0]!] : undefined
    return !!b && !isLegible(b.w * page.z, b.h * page.z)
  }
  const noteAt = (e: Event) => (e.target as Element).closest?.<HTMLElement>(".n[data-id]")?.dataset["id"]
  const board = {
    onwheel: (e: WheelEvent) => {
      if (!isFree()) return
      e.preventDefault()
      const at = one(".board")!.getBoundingClientRect()
      // Pinch zooms; two-finger touchpad swipes pan (or stay put when the wall fits); mouse wheel zooms.
      const isPad = !e.ctrlKey && !e.metaKey && (e.deltaX !== 0 || (e.deltaMode === 0 && Math.abs(e.deltaY) < 40))
      if (isPad) {
        place(page.z, page.x - e.deltaX, page.y - e.deltaY)
        draw()
      } else zoom(Math.exp(-within(-120, e.deltaY, 120) * (e.ctrlKey || e.metaKey ? 0.01 : 0.0022)), e.clientX - at.left, e.clientY - at.top)
    },
    onpointerdown: (e: PointerEvent) => {
      moved = false
      if (!isFree()) return
      if (e.pointerType === "touch") {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (pointers.size === 2) {
          const [p1, p2] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }]
          const at = one(".board")!.getBoundingClientRect()
          grip = undefined
          pinch = {
            dist: Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
            z: page.z,
            midX: (p1.x + p2.x) / 2 - at.left,
            midY: (p1.y + p2.y) / 2 - at.top,
          }
          return
        }
      }
      if (e.button === 0) grip = { x: e.clientX, y: e.clientY, fromX: page.x, fromY: page.y }
    },
    onmouseover: (e: MouseEvent) => {
      if (phone() || grip) return
      const id = noteAt(e)
      clearTimeout(pointing)
      if (id !== page.over) pointing = setTimeout(() => point(id), id === undefined ? 60 : 130)
    },
    onmouseleave: () => {
      clearTimeout(pointing)
      point(undefined)
    },
    // The browser scrolls to what gets the focus, but here the wall is moved instead.
    onscroll: (e: Event) => {
      if (!phone()) Object.assign(e.currentTarget as HTMLElement, { scrollTop: 0, scrollLeft: 0 })
    },
  }
  function point(id: string | undefined) {
    if (page.over === id) return
    page.over = id
    draw()
  }
  function onMove(e: PointerEvent) {
    if (e.pointerType === "touch" && pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pinch && pointers.size === 2) {
        const [p1, p2] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }]
        const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y))
        const asked = within(Math.min(fitting(), 0.6), (pinch.z * dist) / pinch.dist, 3)
        const r = asked / page.z
        Object.assign(page, { dragged: true, over: undefined })
        place(asked, pinch.midX - (pinch.midX - page.x) * r, pinch.midY - (pinch.midY - page.y) * r)
        draw()
        return
      }
    }
    if (!grip) return
    const [dx, dy] = [e.clientX - grip.x, e.clientY - grip.y]
    if (!moved && Math.hypot(dx, dy) < 5) return
    moved = true
    Object.assign(page, { dragged: true, over: undefined })
    place(page.z, grip.fromX + dx, grip.fromY + dy)
    draw()
  }
  function onRelease(e: PointerEvent) {
    pointers.delete(e.pointerId)
    if (pointers.size < 2) pinch = undefined
    grip = undefined
    if (!page.dragged) return
    page.dragged = false
    draw()
  }
  function onFocus(e: FocusEvent) {
    const id = noteAt(e)
    const row = (e.target as Element).closest<HTMLElement>("[data-m]")
    if (e.type === "focusout") {
      if (id !== undefined) point(undefined)
      if (row && page.ring !== undefined && !(e.relatedTarget as Element | null)?.closest("[data-m]")) {
        page.ring = undefined
        draw()
      }
      return
    }
    if (row && row.dataset["m"] !== page.ring) {
      page.ring = row.dataset["m"]
      if (page.ring !== undefined && canPan()) reveal(page.ring)
      return draw()
    }
    if (id === undefined || phone() || !(e.target as Element).matches(":focus-visible")) return
    page.at = id
    if (held() === undefined) reveal(id)
    page.over = id
    draw()
  }

  // ── The keyboard ──────────────────────────────────────────────────────────────────────────────────────────────────
  function onKey(e: KeyboardEvent) {
    if (!app.isConnected || e.defaultPrevented) return
    const at = e.target as HTMLElement
    const isTyping = at.matches?.("input, textarea, select")
    // Out of a field first. What was typed in it stays, there and in the storage.
    if (e.key === "Escape" && at.matches?.("textarea, select") && !e.isComposing) {
      e.preventDefault()
      return one("#head")?.focus({ preventScroll: true })
    }
    if (e.key === "Escape" && at.matches?.("input") && !e.isComposing) {
      e.preventDefault()
      if (at.closest(".find")) {
        if (page.view.k === "results") set(page.lit ? { q: "" } : { q: "", view: { k: page.pair ? "cmp" : "wall" } })
        else if (page.q !== "") set({ q: "" })
      }
      const note = page.at !== undefined ? noteOf(page.at) : null
      return (one("#head") ?? (isShown(note) ? note : one(".n[tabindex='0']")))?.focus({ preventScroll: true })
    }
    const sel = held()
    if (e.key === "Escape" && !isTyping) {
      if (page.fan !== undefined) spread(page.fan)
      else if (sel !== undefined) back()
      else if (listed()) shut()
      else return
      return e.preventDefault()
    }
    if ((e.key === "[" || e.key === "]") && page.pair && !isTyping && !e.metaKey && (!e.ctrlKey || e.altKey)) {
      const D = comparedOf(P, page.pair)
      const all = D ? changedIn(layout(true), D) : []
      if (all.length === 0) return
      e.preventDefault()
      const atIdx = sel !== undefined ? all.indexOf(sel) : -1
      const by = e.key === "]" ? 1 : -1
      const to = all[atIdx < 0 ? (by > 0 ? 0 : all.length - 1) : (atIdx + by + all.length) % all.length]!
      page.at = to
      // From a list, the note comes after it, so that Escape leads back there. From note to note, nothing is added.
      return (sel === undefined ? go : set)({ view: { k: "mech", id: to } })
    }
    if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === "/") {
      const f = one(".find input") as HTMLInputElement | null
      if (!f) return
      e.preventDefault()
      f.focus()
      f.select()
      return
    }
    if (e.key === "b" && page.pair) {
      e.preventDefault()
      return set({ after: !page.after })
    }
    if (isFree()) {
      if (e.key === "+" || e.key === "=") return zoom(1.25)
      if (e.key === "-") return zoom(0.8)
      if (e.key === "0") return fit(1)()
    }
    if (!at.closest?.(".board")) return
    const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[
      e.key
    ]
    if (!step) return
    // A card that is longer than its window scrolls with the arrows, as any text does.
    const card = at.closest<HTMLElement>(".card")
    if (card && step[1] !== 0 && card.scrollHeight > card.clientHeight + 1) return
    e.preventDefault()
    const spots = sel === undefined ? wall().at : around(sel).at
    const here = noteAt(e) ?? sel ?? page.at ?? layout().ids[0]
    const from = here !== undefined ? spots[here] : undefined
    if (!from) return
    const cardBox = sel !== undefined ? spots[sel] : undefined
    const cardMid = cardBox ? cardBox.x + cardBox.w / 2 : undefined
    const fromMid = from.x + from.w / 2
    const towardCard = cardMid !== undefined && !card && sel !== here && step[0] !== 0 && (fromMid < cardMid ? step[0] > 0 : step[0] < 0)
    /** The nearest note in the arrow's direction; one straight ahead before one off to the side. */
    let best: { id: string; far: number } | undefined
    for (const [id, b] of Object.entries(spots)) {
      if (id === here || b.k === "pile" || b.k === "sel") continue
      const [dx, dy] = [b.x + b.w / 2 - fromMid, b.y + b.h / 2 - from.y - from.h / 2]
      if (towardCard && cardMid !== undefined && (fromMid < cardMid ? b.x + b.w / 2 >= cardMid : b.x + b.w / 2 <= cardMid)) continue
      const along = dx * step[0] + dy * step[1]
      const far = along + (Math.abs(dx * step[1]) + Math.abs(dy * step[0])) * 2.2
      if (along >= 4 && (!best || far < best.far)) best = { id, far }
    }
    if (best) focusNote(best.id)
    else if (sel !== undefined && !card) one("#head")?.focus({ preventScroll: true })
  }
  function focusNote(id: string) {
    page.at = id
    draw()
    noteOf(id)?.focus({ preventScroll: !phone(), focusVisible: true } as FocusOptions)
  }
  /** Spread a pile out, or put it together again. */
  function spread(area: string) {
    const isOpen = page.fan === area
    page.fan = isOpen ? undefined : area
    page.over = undefined
    draw()
    if (isOpen) return one(`[data-pile="${CSS.escape(area)}"]`)?.focus({ preventScroll: true })
    const first = Object.entries(around(held()!).at).find(([, b]) => b.k === "fan")
    if (first) {
      page.at = first[0]
      draw()
      noteOf(first[0])?.focus({ preventScroll: true })
    }
  }

  // ── Drawing ───────────────────────────────────────────────────────────────────────────────────────────────────────
  let isDrawing = false
  function draw() {
    // Taking away what has the focus tells the page so, in the middle of drawing.
    if (isDrawing) return
    isDrawing = true
    // What is drawn has to be measured, and what was measured can move what is drawn.
    for (let k = 0; k < 3; k++) {
      if (isFree()) place(page.z, page.x, page.y)
      patch(app, [drawApp()])
      if (!growsAlone) app.querySelectorAll("textarea").forEach(grow)
      const top = one(".top")!.offsetHeight || page.top
      const tall = [...app.querySelectorAll<HTMLElement>(".card > *")].reduce((n, el) => n + el.offsetHeight, 0) || page.tall
      if (top === page.top && Math.abs(tall - page.tall) <= 1) break
      Object.assign(page, { top, tall })
    }
    placeTip()
    isDrawing = false
  }

  /** A field is as tall as its words. Not every browser does that by itself. */
  const growsAlone = !!globalThis.CSS?.supports?.("field-sizing", "content")
  const grow = (el: HTMLTextAreaElement) => {
    el.style.height = "auto"
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight + 3}px`
  }

  function drawApp(): Drawn {
    const g = layout()
    const s: Shown = {
      talk: {
        talk: store.talk,
        kept: store.kept,
        writing: page.writing,
        restoreWords: page.restoreWords,
        ...(page.copied ? { copied: page.copied } : {}),
        ...(page.restored !== undefined ? { restored: page.restored } : {}),
      },
      ...(page.work.live || page.view.k === "work" ? { work: page.work } : {}),
      P,
      g,
      after: page.after,
      all: page.all,
      clean: page.clean,
      q: page.q,
      ...(page.pair ? { pair: page.pair } : {}),
      ...(page.lit ? { lit: page.lit } : {}),
    }
    const sel = held()
    const isWall = sel === undefined && !phone()
    const how = [
      "app",
      sel !== undefined && "picked",
      listed() && "listed",
      canPan() && "pan",
      page.dragged && "drag",
      isFar() && "far",
      isWall && page.z < 1 && (wall().at[g.ids[0]!]?.h ?? 0) * page.z < 45 && "tight",
      isWall && page.z >= 1.55 && "close",
    ]
    return h(
      "div",
      { class: how.filter(Boolean).join(" ") },
      header(s),
      h("div", { class: "body" }, drawBoard(s, sel), listed() && list(s)),
      sel === undefined && foot(s),
    )
  }

  function header(s: Shown): Drawn {
    const { pair, after } = s
    const c = changeOf(P, pair)
    const isLocal = !!pair && "local" in pair
    const inGame = !pair || (after ? "since" in pair : (!!c && c.on.length === 0) || isLocal)
    const tone = inGame ? "" : c || isLocal ? " on" : " past"
    const search_ = (e: Event) => {
      const q = (e.target as HTMLInputElement).value
      if (q.trim().length > 1) return set({ q, view: { k: "results" } })
      // One letter finds nothing yet, so what is shown stays, until there were results to put away.
      if (page.view.k === "results" && !page.lit) return set({ q, view: { k: page.pair ? "cmp" : "wall" } })
      set({ q })
    }
    const half = (isAfter: boolean, small: string, name: string) =>
      h(
        "div",
        { class: `side${isAfter === after ? " y" : ""}` },
        h(
          "button",
          {
            type: "button",
            class: "big_",
            title: "Switch between Before and After (b)",
            "aria-pressed": String(isAfter === after),
            onclick: () => set({ after: isAfter }),
          },
          h("span", { class: "small_" }, small),
          h("span", { class: "name_" }, name),
        ),
      )
    const n = P.problems.length
    // Both sides' words share one place, so the header is as tall in Before as in After and the wall stays put.
    const heads = pair ? [true, false] : [true]
    const live = page.work.live
    return h(
      "header",
      { class: `top${pair ? " vs" : ""}${tone}` },
      h(
        "div",
        { class: "who" },
        h("h1", {}, P.title),
        h(
          "div",
          { class: "strip" },
          heads.map((w) => {
            const [viewing, fresh] = headline(P, pair, w)
            return h(
              "p",
              { class: pair && w !== after ? "hid" : "" },
              h("strong", {}, viewing),
              " ",
              h("span", {}, fresh),
              !pair && " ",
              !pair &&
                h("button", { type: "button", class: "lk about", onclick: () => go({ view: { k: "check" } }) }, "What the check covers"),
            )
          }),
        ),
      ),
      !!pair &&
        h(
          "div",
          { class: "cmp", role: "group", "aria-label": "The two versions compared" },
          sidesOf(P, pair).map(([small, name], i) => half(i === 1, small, name)),
        ),
      !!pair &&
        h(
          "button",
          {
            type: "button",
            class: "leave",
            onclick: () => start_({ pair: undefined, after: true, view: { k: c && listed() ? (c.answers ? "talk" : "changes") : "wall" } }),
          },
          "Stop comparing",
        ),
      n > 0 &&
        h(
          "button",
          { type: "button", class: `trouble${inGame ? "" : " hid"}`, onclick: () => go({ view: { k: "wrong" } }) },
          `${some(n, "thing disagrees", "things disagree")} with the code`,
        ),
      !!live &&
        h(
          "div",
          { class: "live-bar", role: "group", "aria-label": "Live working tree controls" },
          h(
            "div",
            { class: "live-src" },
            h(
              "button",
              {
                type: "button",
                class: live.source === "local" ? "y" : "",
                "aria-pressed": String(live.source === "local"),
                title: `Show local working tree (${live.branch})`,
                onclick: () => {
                  if (live.source !== "local") void fetchOverview("local")
                },
              },
              `Local (${live.branch})`,
              !!P.local?.dirty && h("span", { class: "dot", "aria-label": "uncommitted edits" }),
            ),
            h(
              "button",
              {
                type: "button",
                class: live.source === "main" ? "y" : "",
                "aria-pressed": String(live.source === "main"),
                title: `Show ${P.main.name}`,
                onclick: () => {
                  if (live.source !== "main") void fetchOverview("main")
                },
              },
              P.main.name,
            ),
          ),
          !!P.local &&
            P.local.changedFiles > 0 &&
            h(
              "button",
              {
                type: "button",
                class: `live-btn${isLocal ? " y" : ""}`,
                onclick: () => follow({ local: true }),
              },
              `Diff local (${P.local.changedFiles})`,
            ),
          h(
            "button",
            {
              type: "button",
              class: "live-btn",
              title: "Reload mechanics and open PRs",
              disabled: page.work.busy === "refresh",
              onclick: () => void refreshLive(true),
            },
            page.work.busy === "refresh" ? "Refreshing…" : "Refresh",
          ),
        ),
      h(
        "label",
        { class: "find" },
        h("span", { class: "unseen" }, "Find a mechanic by name or by what it does"),
        h("input", {
          type: "search",
          title: "Press / to search",
          value: page.q,
          oninput: search_,
          placeholder: pair ? "Find a mechanic" : "Find by name or by what it does",
        }),
      ),
      tabs(s),
    )
  }

  function tabs(s: Shown): Drawn {
    const { pair } = s
    const { k } = page.view
    const { unsent, away } = waiting(s)
    const comments = unsent.length + away.length
    const drafts = draftsToRead(P).length
    const talk = `Comments${comments > 0 ? ` ${comments}` : ""}`
    const news = some(drafts, "draft", "drafts")
    const number = changeOf(P, pair)?.number ?? stepOf(P, pair)?.number
    const isLocal = !!pair && "local" in pair
    const wb = page.work.live ? workbenchBadge(page.work.tasks) : undefined
    const wbWord = phone() ? "Work" : "Workbench"
    const wbBase = wb && wb.active > 0 ? `${wbWord} ${wb.active}` : wbWord
    const wbNews = wb && wb.waiting > 0 ? some(wb.waiting, "question", "questions") : undefined
    const tab = (name: string | Drawn[], on: boolean, next: Partial<Look>, only = false, says?: string) =>
      h(
        "button",
        {
          type: "button",
          class: [only && "only", on && "y"].filter(Boolean).join(" "),
          "aria-pressed": String(on),
          "aria-label": says,
          // Pressed once more it closes its list, except on a phone, where the wall has a button of its own.
          onclick: () => (only || (on && !phone()) ? shut() : start_(next)),
        },
        name,
      )
    return h(
      "nav",
      { class: "seg", "aria-label": "Lists beside the wall" },
      tab(phone() ? "Wall" : "The wall", !listed(), {}, true),
      tab(phone() ? "Next" : "What’s next", k === "next", { view: { k: "next" } }),
      tab(`Changes ${P.changes.length}`, k === "changes", { view: { k: "changes" } }),
      // A narrow window has no room for both beside each other.
      drafts > 0
        ? tab(
            [h("span", {}, talk), h("span", { class: "comma" }, ", "), h("span", { class: "news" }, news)],
            k === "talk",
            { view: { k: "talk" } },
            false,
            `${talk}, ${news} to read`,
          )
        : tab(talk, k === "talk", { view: { k: "talk" } }),
      !!wb &&
        (wbNews
          ? tab(
              [h("span", {}, wbBase), h("span", { class: "comma" }, ", "), h("span", { class: "news" }, wbNews)],
              k === "work",
              { view: { k: "work" } },
              false,
              `${wbBase}, ${wbNews} waiting`,
            )
          : tab(wbBase, k === "work", { view: { k: "work" } })),
      (!!pair || !!P.since) &&
        tab(isLocal ? "Local" : number !== undefined ? `#${number}` : "Compare", k === "cmp", {
          view: { k: "cmp" },
          ...(pair ? {} : { pair: { since: true }, after: true }),
        }),
    )
  }

  // ── The wall ──────────────────────────────────────────────────────────────────────────────────────────────────────
  function drawBoard(s: Shown, sel: string | undefined): Drawn {
    const { g } = s
    const spots: Wall | Held = sel === undefined ? wall() : around(sel)
    const isPicked = "card" in spots
    const lines = { all: "", arr: "", two: "", one: "", in: "", inArr: "", out: "", outArr: "", hot: "" }
    if (page.calm && !phone() && page.fan === undefined) {
      const isHot = (l: { from: string; to: string }) => page.over !== undefined && (l.from === page.over || l.to === page.over)
      if (isPicked) {
        for (const l of threadsOf(g, sel!, spots)) {
          lines[l.far ? "two" : "one"] += l.d
          if (isHot(l)) lines.hot += l.d
        }
      } else if (page.web || page.over !== undefined) {
        for (const l of linksFor(g, spots)) {
          if (page.over !== undefined && l.to === page.over) {
            lines.in += l.d
            lines.inArr += l.arrow
          } else if (page.over !== undefined && l.from === page.over) {
            lines.out += l.d
            lines.outArr += l.arrow
          } else if (page.web) {
            lines.all += l.d
            lines.arr += l.arrow
          }
        }
      }
    }
    const box = (b: { x: number; y: number; w: number }) => `left:${b.x}px;top:${b.y}px;width:${b.w}px`
    const { z, x, y } = page
    const move = isPicked || phone() ? "none" : `translate(${x}px,${y}px) scale(${z})`
    return h(
      "main",
      {
        class: "board",
        "aria-label": "The wall. Move between notes with the arrow keys. Enter picks one up, and Escape puts it back",
        style: phone() ? `height:${spots.H}px` : undefined,
        ...board,
      },
      h(
        "div",
        { class: "world", style: `transform:${move};--small:${isPicked || z >= 1 || phone() ? SMALLEST : SMALLEST / z}px` },
        h(
          "svg",
          { class: "ln", "aria-hidden": "true" },
          (["all", "arr", "two", "one", "in", "inArr", "out", "outArr", "hot"] as const).map((k) =>
            h("path", { class: `ln-${k}`, d: lines[k] }),
          ),
        ),
        isPicked
          ? spots.heads.map((a, k) =>
              h("h3", { key: `head ${k}`, class: `hd c${a.right ? " right" : ""}${page.calm ? "" : " away"}`, style: box(a) }, a.words),
            )
          : spots.heads.map((a) =>
              h(
                "h2",
                {
                  key: `area ${a.area}`,
                  class: "hd",
                  style: `left:${a.x}px;top:${a.y}px;max-width:${a.w}px;font-size:${isFar() ? Math.min(30, 17 / z) : z > 1 ? Math.max(8, 15 / z) : phone() ? 15 : Math.max(15, SMALLEST / z)}px`,
                },
                nameOf(a.area),
              ),
            ),
        notes(s, sel, spots),
      ),
      g.ids.length === 0 && h("p", { class: "empty" }, "No mechanic has a file yet."),
      isPicked && card(s, sel!, spots),
      isPicked && ways(sel!, spots),
      isPicked && walkThrough(s, sel!),
      isPicked && spots.piles.filter((p) => p.ids.length > 0).map((p) => pile(s, p)),
      tip(s, sel),
    )
  }

  function notes(s: Shown, sel: string | undefined, spots: Wall | Held): Drawn[] {
    const { g, pair, after, lit } = s
    const D = comparedOf(P, pair)
    const c = changeOf(P, pair)
    const on = !!D && after
    const hasQ = page.q.trim().length > 1
    const found =
      page.view.k === "results"
        ? new Set(
            lit && hasQ
              ? search(P, g, page.q).ids.filter((id) => inState(g, lit).includes(id))
              : lit
                ? inState(g, lit)
                : search(P, g, page.q).ids,
          )
        : undefined
    const numbers = new Map(
      page.view.k === "next" && !D ? P.roadmap.flatMap((r) => (r.id !== undefined ? [[r.id, r.number] as const] : [])) : [],
    )
    const past = !!pair && !("since" in pair && after) && !c
    const wrong = new Set(past ? [] : P.problems.map((p) => p.id).filter((id) => !(c && on && D.stated.some((t) => t.id === id))))
    const hoverNeeds = page.over !== undefined && sel === undefined && g.M[page.over] ? g.M[page.over]!.needs : []
    const hoverRev = page.over !== undefined && sel === undefined && g.rev[page.over] ? g.rev[page.over]! : []
    const ringIn = new Set(page.ring !== undefined ? [] : hoverNeeds)
    const ringOut = new Set(page.ring !== undefined ? [] : hoverRev)
    const ringed = new Set(page.ring !== undefined ? [page.ring] : [...hoverNeeds, ...hoverRev])
    const comments = countsOf(s)
    const { z } = page
    const isWall = sel === undefined && !phone()
    const isClose = isWall && z >= 1.55
    const reachable = (id?: string) => id !== undefined && !!spots.at[id] && !["pile", "sel"].includes(spots.at[id].k)
    const side_ = "card" in spots ? spots : undefined
    const stop = [page.at, side_?.right.find(reachable), side_?.left.find(reachable), g.ids[0]].find(reachable)
    /** Whether the version shown has the tie that puts a note where it is: the places are those of both sides. */
    const isTied = (id: string): boolean => {
      if (!side_ || !D) return true
      const needs = (a: string, b: string) => g.M[a]!.needs.includes(b)
      if (side_.left.includes(id)) return needs(sel!, id)
      if (side_.right.includes(id)) return needs(id, sel!)
      if (side_.farLeft.includes(id)) return side_.left.some((n) => needs(n, id))
      if (side_.farRight.includes(id)) return side_.right.some((n) => needs(id, n))
      return true
    }

    return g.ids.map((id, j) => {
      const m = g.M[id]!
      const b: Place = spots.at[id]!
      const mark = on ? D.mark[id] : undefined
      const isOut = b.k === "pile" || b.k === "sel"
      const part = on && mark && mark !== "may" ? shareOf(D, id) : undefined
      const isLoose = !isTied(id)
      const tag = isLoose && !m.gone ? (after ? "No longer" : "Not yet") : tagOf(s, id)
      const still = on && !m.gone && D.still.includes(id)
      const isMute = !m.gone && (found && (found.size > 0 || (!!lit && hasQ)) ? !found.has(id) : on ? !mark || mark === "may" : false)
      const number = numbers.get(id)
      const said = m.gone ? 0 : (comments.get(id) ?? 0)
      const look = [
        `n k-${b.k}`,
        paintOf(P, m.area),
        m.gone ? "none" : lookOf(m),
        isMute && b.k !== "sel" && "mute",
        mark === "may" && "may",
        page.ring === id || ringed.has(id) ? ["ring", ringIn.has(id) && "ring-in", ringOut.has(id) && "ring-out"].filter(Boolean).join(" ") : "",
        page.over === id && "up",
        b.thin && "thin",
        b.wrap && "wrap",
        isLoose && "loose",
        wrong.has(id) && "bad",
        number !== undefined && "numbered",
        said > 0 && b.k !== "two" && "has-cm",
      ]
      const name = sel !== undefined ? g.M[sel]!.name : ""
      const says = [
        m.name,
        m.gone ? tagOf(s, id).toLowerCase() : LITS[m.state][0],
        `in ${nameOf(m.area)}`,
        !m.gone && tagOf(s, id, true),
        !m.gone && hasGap(m) && "has known gaps",
        number !== undefined && `number ${number} on the roadmap`,
        said > 0 && some(said, "comment", "comments"),
        mark === "may" ? "might be affected" : part !== undefined && `its code is ${percent(part)} of the change`,
        still && "its description didn’t change",
        wrong.has(id) && "disagrees with the code",
        isLoose
          ? `${after ? "no longer" : "not yet"} tied to ${name}`
          : side_?.left.includes(id)
            ? `needed by ${name}`
            : side_?.right.includes(id)
              ? `relies on ${name}`
              : (side_?.farLeft.includes(id) || side_?.farRight.includes(id)) && `one step further from ${name}`,
      ]
      const size =
        b.k === "two" ? 12.5 : !isWall ? NAME_SIZE : z > 1 ? Math.min(17, NAME_SIZE + (z - 1) * 2.4) / z : Math.max(NAME_SIZE, SMALLEST / z)
      const hasBadge = (said > 0 || number !== undefined) && !phone() && !isClose
      const lines =
        b.k === "wall"
          ? phone()
            ? 5
            : isClose
              ? 2
              : linesThatFit(b.h * Math.min(1, z) - (hasBadge ? 10 : 0))
          : b.k === "one"
            ? Math.min(3, Math.max(1, Math.floor((b.h - 1) / 15)))
            : 2
      const more = isClose && !m.gone ? firstSentence(m.text[0] ?? m.points[0] ?? "") : ""
      const moreLines = Math.max(1, Math.floor((b.h * z - 12 - Math.ceil((m.name.length * 8.2) / (b.w * z - 16)) * 17.5) / 16.4))
      const wait = page.calm ? 0 : (j * 37) % 70
      return h(
        "button",
        {
          key: id,
          type: "button",
          class: look.filter(Boolean).join(" "),
          "data-id": id,
          tabindex: id === stop ? "0" : "-1",
          "aria-hidden": isOut ? "true" : undefined,
          "aria-label": says.filter(Boolean).join(", "),
          "aria-describedby": page.over === id && !isOut ? "tip" : undefined,
          style: `transform:translate(${b.x}px,${b.y}px);width:${b.w}px;height:${b.h}px;font-size:${size}px;--wait:${wait}ms`,
          // A drag that ends on a note is no click. One from the keyboard has no detail, and always is.
          onclick: (e: MouseEvent) => (moved && e.detail !== 0 ? (moved = false) : follow({ mech: id })),
        },
        number !== undefined && h("span", { class: "num" }, String(number)),
        said > 0 && b.k !== "two" && h("span", { key: "said", class: "cm", "aria-hidden": "true" }, String(said)),
        h("span", { class: "nm", style: `-webkit-line-clamp:${lines}` }, m.name),
        more !== "" && h("span", { class: "mo", style: `font-size:${NAME_SIZE / z}px;-webkit-line-clamp:${moreLines}` }, more),
        (still || tag !== "" || part !== undefined) &&
          h(
            "span",
            { class: "st", "aria-hidden": "true" },
            still && h("span", { class: "sk" }, "!"),
            tag !== "" && h("span", { class: "tg" }, tag),
            part !== undefined && h("span", { class: `pc${part >= MUCH_ ? " big" : ""}` }, part < 1 ? "<1%" : `${part}%`),
          ),
      )
    })
  }

  // ── A note picked up ──────────────────────────────────────────────────────────────────────────────────────────────
  function card(s: Shown, id: string, { card: b }: Held): Drawn {
    // Both sides' words share the card, so that it is as tall in Before as in After and nothing moves between them.
    const sides = s.pair ? [true, false] : [s.after]
    const m = s.g.M[id]!
    return h(
      "section",
      {
        class: `card ${paintOf(P, m.area)}${m.gone ? " none" : ""}${page.calm ? "" : " away"}`,
        "aria-label": "The note you picked up",
        style: `left:${b.x}px;top:${b.y}px;width:${b.w}px${phone() ? "" : `;max-height:${b.h}px`}`,
      },
      h(
        "div",
        { class: "words strip" },
        sides.map((after) => {
          const isShown_ = after === s.after
          const p = panelWith(isShown_ ? s : { ...s, after, g: layout(after) }, page.view, today())
          return h(
            "div",
            { key: String(after), class: isShown_ ? "" : "hid" },
            title(p, isShown_),
            h("div", { class: "groups" }, p.groups.map(group)),
          )
        }),
      ),
      // It keeps its room where the note isn't there, or the card would be lower in Before.
      h("div", { key: "foot", class: m.gone ? "hid" : "" }, writeIn(cardField(s, id))),
    )
  }

  /** The way back: the whole wall, then the notes picked up before this one. */
  function ways(id: string, { card: b }: Held): Drawn {
    const before = trail()
    const from = page.past.length - before.length
    const toList = (page.past[from - 1]?.view.k ?? (page.pair ? "cmp" : "wall")) !== "wall"
    return h(
      "nav",
      { class: "trail", "aria-label": "Notes you picked up", style: phone() ? undefined : `max-width:${b.x - 44}px` },
      // On a phone a list takes the wall's place, and then that is where this leads.
      h("button", { type: "button", onclick: () => backTo(from - 1) }, phone() && toList ? "← Back" : "← Whole wall"),
      before
        .map((l, k) => [l.view.k === "mech" ? (layout().M[l.view.id]?.name ?? l.view.id) : "", from + k] as const)
        .slice(-3)
        .map(([name, k]) => h("button", { type: "button", class: "tr", onclick: () => backTo(k) }, name)),
      h("span", { class: "tr y", "aria-current": "page" }, layout().M[id]!.name),
    )
  }

  function walkThrough({ pair }: Shown, id: string): Drawn | false {
    const D = comparedOf(P, pair)
    const all = D ? changedIn(layout(true), D) : []
    if (all.length === 0) return false
    const at = all.indexOf(id)
    const turn = (by: number) => (e: Event) => {
      const to = all[at < 0 ? (by > 0 ? 0 : all.length - 1) : (at + by + all.length) % all.length]!
      // Not what has the focus: Safari gives a button none when it is clicked.
      const button = e.currentTarget as HTMLElement
      page.at = to
      if (to !== id) set({ view: { k: "mech", id: to } })
      // Whoever goes through them presses the same arrow again.
      button.focus({ preventScroll: true })
    }
    return h(
      "div",
      { class: "walk", role: "group", "aria-label": "Go through the changed notes" },
      h(
        "span",
        { "aria-live": "polite" },
        at < 0 ? some(all.length, "changed note", "changed notes") : `Changed note ${at + 1} of ${all.length}`,
      ),
      h("button", { type: "button", "aria-label": "Previous changed note", title: "Previous changed note ([)", onclick: turn(-1) }, "←"),
      h("button", { type: "button", "aria-label": "Next changed note", title: "Next changed note (])", onclick: turn(1) }, "→"),
    )
  }

  function pile({ pair, after }: Shown, { area, ids, x, y, w }: Held["piles"][number]): Drawn {
    const D = after ? comparedOf(P, pair) : undefined
    const isOpen = page.fan === area
    const isDull = !!D && !ids.some((id) => D.mark[id] && D.mark[id] !== "may")
    return h(
      "button",
      {
        key: `pile ${area}`,
        type: "button",
        class: `pile ${paintOf(P, area)}${isDull ? " dull" : ""}${isOpen ? " y" : ""}`,
        "data-pile": area,
        "aria-expanded": String(isOpen),
        style: `left:${x}px;top:${y}px;width:${w}px`,
        onclick: () => spread(area),
      },
      h("span", {}, nameOf(area)),
      h("span", {}, String(ids.length)),
    )
  }

  // ── The small card about a note that is pointed at ────────────────────────────────────────────────────────────────
  function tip(s: Shown, sel: string | undefined): Drawn | false {
    const id = page.over
    const m = id !== undefined ? s.g.M[id] : undefined
    const b = id !== undefined ? (sel === undefined ? wall() : around(sel)).at[id] : undefined
    if (id === undefined || !m || !b || phone() || b.k === "pile" || b.k === "sel") return false
    const D = s.after ? comparedOf(P, s.pair) : undefined
    const names = (all: string[]) => (all.length > 4 ? `${all.length} others` : all.map((n) => s.g.M[n]!.name).join(", ") || "nothing")
    const part = D && D.mark[id] !== "may" ? shareOf(D, id) : undefined
    const tag = tagOf(s, id, true)
    const what =
      D?.mark[id] === "may"
        ? "Not changed itself, but relies on something that is."
        : [
            !m.gone && tag !== "" && `${tag}.`,
            part !== undefined && `${part < 1 ? "Under 1%" : `${part}%`} of the change.`,
            D?.still.includes(id) && "Its description didn’t change.",
          ]
            .filter(Boolean)
            .join(" ")
    const says = m.gone ? whereabouts(s, id) : firstSentence(m.text[0] ?? m.points[0] ?? "")
    const gaps = hasGap(m) && !m.gone ? missing(m).reduce((n, p) => n + p.text.length + p.points.length, 0) : 0
    return h(
      "div",
      { key: "tip", class: "tip", id: "tip", role: "tooltip" },
      h("strong", { class: "name_" }, m.name),
      h("span", { class: "note" }, `${m.gone ? tag : LITS[m.state][0]}, in ${nameOf(m.area)}`),
      what !== "" && h("p", { class: "b" }, what),
      says !== "" && h("p", {}, says),
      !m.gone && h("p", {}, h("strong", {}, "Needs"), ` ${names(m.needs.filter((n) => s.g.M[n]))}`),
      !m.gone && h("p", {}, h("strong", {}, "Relied on by"), ` ${names(s.g.rev[id]!)}`),
      gaps > 0 && h("p", {}, gaps === 1 ? "One known gap" : `${gaps} known gaps`),
    )
  }
  function placeTip() {
    const el = one(".tip")
    if (!el || page.over === undefined) return
    const sel = held()
    const spots = (sel === undefined ? wall() : around(sel)).at
    const { W, H } = boardOf(room(), sel !== undefined)
    const [z, x, y] = sel === undefined ? [page.z, page.x, page.y] : [1, 0, 0]
    const seen = (b: Place) => ({ x: b.x * z + x, y: b.y * z + y, w: b.w * z, h: b.h * z })
    const g = layout()
    const kin =
      sel === undefined ? [...g.M[page.over]!.needs, ...g.rev[page.over]!] : Object.keys(spots).filter((n) => spots[n]!.k !== "pile")
    const at = tipSpot(
      seen(spots[page.over]!),
      kin.filter((n) => n !== page.over && spots[n]).map((n) => seen(spots[n]!)),
      TIP,
      el.offsetHeight,
      W,
      H,
    )
    el.style.left = `${at.x}px`
    el.style.top = `${at.y}px`
  }

  // ── Under the wall ────────────────────────────────────────────────────────────────────────────────────────────────
  function foot(s: Shown): Drawn {
    const D = s.after ? comparedOf(P, s.pair) : undefined
    const links = s.g.ids.reduce((n, id) => n + s.g.rev[id]!.length, 0)
    const button = (words: string, onclick: () => void, more: Record<string, string> = {}) =>
      h("button", { type: "button", onclick, ...more }, words)
    return h(
      "footer",
      { class: "foot" },
      D ? legend(D) : key(s),
      h(
        "div",
        { class: "ctl" },
        links > 0 &&
          button(`${page.web ? "Hide the" : "Show all"} ${some(links, "link", "links")}`, () => ((page.web = !page.web), draw()), {
            class: page.web ? "y" : "",
          }),
        button("−", () => zoom(1 / 1.3), { "aria-label": "Zoom out" }),
        button(`${Math.round(page.z * 100)}%`, fit(1), {
          class: "now",
          "aria-label": `Zoomed to ${Math.round(page.z * 100)}%. Back to normal size`,
        }),
        button("+", () => zoom(1.3), { "aria-label": "Zoom in", title: "Zoom in (past 155% shows descriptions)" }),
        button("Fit", () => fit(fitting())()),
      ),
    )
  }

  function legend(D: NonNullable<ReturnType<typeof comparedOf>>): Drawn {
    const says = (kid: (Drawn | false)[], words: string) => h("span", { class: "lgi" }, kid, words)
    return h(
      "div",
      { class: "legend" },
      D.still.length > 0 &&
        h(
          "span",
          { class: "lgi" },
          h("span", { class: "sk", "aria-hidden": "true" }, "!"),
          h("strong", {}, "Code changed, description didn’t"),
        ),
      Object.keys(D.size).length > 0 &&
        says(
          [h("span", { class: "pc", "aria-hidden": "true" }, "4%"), h("span", { class: "pc big", "aria-hidden": "true" }, "16%")],
          `Share of the change, blue from ${MUCH_}%`,
        ),
      Object.values(D.mark).includes("may") && says([h("span", { class: "sw may_", "aria-hidden": "true" })], "Might be affected"),
      says([h("span", { class: "sw not_", "aria-hidden": "true" })], "Not touched"),
    )
  }

  function key({ g, pair }: Shown): Drawn {
    const D = comparedOf(P, pair)
    const count = (lit: Lit) => {
      if (!D) return String(inState(g, lit).length)
      const [was, is] = [D.before, D.after].map(
        (over) => Object.values(side(P, over)).filter((m) => (lit === "gaps" ? hasGap(m) : m.state === lit)).length,
      )
      return was === is ? String(is) : `${was} → ${is}`
    }
    const move = (e: KeyboardEvent) => {
      const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]
      const from = (e.target as HTMLElement).closest<HTMLElement>("[data-lit]")
      if (!by || !from) return
      e.preventDefault()
      const all = [...app.querySelectorAll<HTMLElement>("[data-lit]")]
      const to = all[(all.indexOf(from) + by + all.length) % all.length]!
      page.keyAt = to.dataset["lit"] as Lit
      draw()
      to.focus()
    }
    return h(
      "div",
      { class: "key", role: "toolbar", "aria-label": "Keep the colour only on notes in one state", onkeydown: move },
      (Object.keys(LITS) as Lit[]).map((lit) => {
        const on = page.lit === lit
        const toggle = () =>
          set(on ? { lit: undefined, view: { k: page.q.trim().length > 1 ? "results" : page.pair ? "cmp" : "wall" } } : { lit, view: { k: "results" } })
        return h(
          "button",
          {
            type: "button",
            class: on ? "y" : "",
            "data-lit": lit,
            tabindex: lit === (page.lit ?? page.keyAt) ? "0" : "-1",
            "aria-pressed": String(on),
            onclick: toggle,
          },
          h("span", { class: `sw ${lit === "gaps" ? "s-live gap" : `s-${lit}`}`, "aria-hidden": "true" }),
          h("span", {}, LITS[lit][0]),
          h("strong", {}, count(lit)),
        )
      }),
    )
  }

  // ── The lists, and the words on a card ────────────────────────────────────────────────────────────────────────────
  function list(s: Shown): Drawn {
    const p = panelWith(s, page.view, today())
    const isDeep = page.past.some((l) => l.view.k !== "wall")
    const ring = (e: Event) => {
      const id = (e.target as Element).closest<HTMLElement>("[data-m]")?.dataset["m"]
      if (id === page.ring) return
      page.ring = id
      if (id !== undefined && canPan()) reveal(id)
      draw()
    }
    return h(
      "aside",
      {
        class: "panel",
        "aria-label": "The list beside the wall",
        onmouseover: ring,
        onmouseleave: () => {
          page.ring = undefined
          draw()
        },
      },
      h(
        "div",
        { class: "acts" },
        h("span", {}, isDeep && h("button", { type: "button", onclick: back }, "← Back")),
        h("button", { type: "button", onclick: shut }, "Close"),
      ),
      h("div", { "aria-live": "polite" }, title(p, true)),
      h("div", { class: "groups" }, p.groups.map(group)),
    )
  }
  const title = (p: Panel, isShown_: boolean): Drawn[] => [
    h("h2", { id: isShown_ ? "head" : undefined, tabindex: "-1" }, p.title),
    ...(p.meta
      ? [h("p", { class: "meta" }, !!p.swatch && h("span", { class: `sw ${p.swatch}`, "aria-hidden": "true" }), h("span", {}, p.meta))]
      : []),
  ]

  const bit = (b: Bit): Drawn =>
    "x" in b
      ? h(b.is ?? "span", { class: [b.bold && "b", b.italic && "i", b.code && "c", b.hit && "hit"].filter(Boolean).join(" ") || undefined }, b.x)
      : "go" in b
        ? h("button", { type: "button", class: "lk", onclick: () => follow(b.go) }, b.k)
        : h("a", { href: b.href, target: "_blank", rel: "noreferrer" }, b.k)

  /** A field for a comment. Control or Command with Enter adds, as in most such fields; Enter alone is a new line. */
  const writeIn = (f: Field): Drawn =>
    h(
      "div",
      { key: `field ${f.key}`, class: "say" },
      h("textarea", {
        "data-key": f.key,
        value: f.words,
        rows: 1,
        maxlength: MOST_LETTERS,
        "aria-label": f.to.note !== undefined && f.edit === undefined && f.to.ask === undefined ? `${f.label}: ${f.to.name}` : f.label,
        placeholder: f.label,
        oninput: (e: Event) => type(f, (e.target as HTMLTextAreaElement).value),
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.isComposing) return
          e.preventDefault()
          add(f)
        },
      }),
      h("button", { type: "button", class: "add", title: "Ctrl or Cmd with Enter does the same", onclick: () => add(f) }, f.button),
      f.closes && action({ words: "Cancel", deed: { do: "leave", key: f.key } }),
    )
  const action = (a: Act): Drawn =>
    h(
      "button",
      {
        key: `${a.words} ${JSON.stringify(a.deed)}`,
        type: "button",
        class: a.on === undefined ? "lk" : `opt${a.on ? " y" : ""}`,
        "aria-pressed": a.on === undefined ? undefined : String(a.on),
        onclick: (e: MouseEvent) => act(a.deed, e.currentTarget as HTMLElement),
      },
      a.words,
    )
  const acts = (all?: Act[]) => !!all?.length && h("div", { class: "acts2" }, all.map(action))
  const bubble = (q: Said): Drawn =>
    h(
      "div",
      { key: q.id, class: "said", "data-r": q.id },
      !!q.lead && h("p", { class: "lead" }, q.lead),
      q.field ? writeIn(q.field) : h("blockquote", { class: "qt" }, q.words),
      acts(q.acts),
    )

  const group = (g: Group): Drawn => {
    const isOpen = !g.fold || page.folds.has(g.fold)
    const heading = g.go
      ? h("button", { type: "button", class: "hb", onclick: () => follow(g.go!) }, g.title!)
      : h(g.is ?? "span", {}, g.title ?? "")
    const fold = () => {
      if (!g.fold) return
      if (isOpen) page.folds.delete(g.fold)
      else page.folds.add(g.fold)
      draw()
    }
    return h(
      "section",
      {
        key: g.id ?? (g.field ? `of ${g.field.key}` : undefined),
        "data-g": g.id,
        class: ["g", g.look && `g-${g.look}`, g.fold && "g-fold"].filter(Boolean).join(" "),
      },
      !!g.title && !g.fold && h("h3", { tabindex: g.id !== undefined && !g.go ? "-1" : undefined }, heading),
      !!g.fold &&
        h(
          "h3",
          {},
          h(
            "button",
            { type: "button", class: "fold", "aria-expanded": String(isOpen), onclick: fold },
            h("svg", { "aria-hidden": "true", width: 12, height: 12, viewBox: "0 0 12 12" }, h("path", { d: "M4 1.5 8.5 6 4 10.5" })),
            heading,
          ),
        ),
      isOpen && [
        g.said?.map(bubble),
        g.text?.map((t) => h("p", {}, t.map(bit))),
        g.id === "new-idea-box" &&
          h(
            "div",
            { key: "idea-form", class: "idea-form" },
            h(
              "label",
              {},
              h("span", {}, "Name"),
              h("input", {
                type: "text",
                value: page.work.idea.name,
                placeholder: "e.g. Wall jump",
                oninput: (e: Event) => {
                  page.work.idea.name = (e.target as HTMLInputElement).value
                  page.work.error = undefined
                  draw()
                },
              }),
            ),
            h(
              "label",
              {},
              h("span", {}, "Area"),
              h(
                "select",
                {
                  value: page.work.idea.area,
                  onchange: (e: Event) => {
                    page.work.idea.area = (e.target as HTMLSelectElement).value
                    draw()
                  },
                },
                Object.entries(P.areas).map(([key, label]) =>
                  h("option", { key, value: key, selected: page.work.idea.area === key }, label),
                ),
              ),
            ),
            h(
              "label",
              {},
              h("span", {}, "What players do"),
              h("textarea", {
                value: page.work.idea.desc,
                rows: 2,
                placeholder: "One or two sentences describing the mechanic",
                oninput: (e: Event) => {
                  page.work.idea.desc = (e.target as HTMLTextAreaElement).value
                  draw()
                },
              }),
            ),
            h(
              "button",
              {
                type: "button",
                class: "main",
                disabled: page.work.busy === "idea",
                onclick: (e: MouseEvent) => act({ do: "createIdea" }, e.currentTarget as HTMLElement),
              },
              page.work.busy === "idea" ? "Creating…" : "Create idea file",
            ),
          ),
        !!g.flag && h("p", { class: "fl" }, h("span", { class: "sk", "aria-hidden": "true" }, "!"), h("span", {}, g.flag)),
        !!g.points?.length &&
          h(
            "ul",
            { class: "dots" },
            g.points.map((t) => h("li", {}, t.map(bit))),
          ),
        !!g.rows?.length &&
          h(
            "ul",
            {},
            g.rows.map((r) =>
              h(
                "li",
                {},
                row(r),
                r.quote?.map((q) => h("p", { class: "quote" }, q.map(bit))),
              ),
            ),
          ),
        !!g.quote && h("p", { class: "quote" }, g.quote.map(bit)),
        !!g.more && h("button", { type: "button", class: "lk more", onclick: () => follow(g.more!.go) }, g.more.words),
        !!g.main &&
          h(
            "button",
            { key: "main", type: "button", class: "main", onclick: (e: MouseEvent) => act(g.main!.deed, e.currentTarget as HTMLElement) },
            g.main.words,
          ),
        acts(g.acts),
        !!g.field && writeIn(g.field),
        !!g.end && h("p", { class: "end" }, g.end),
        !!g.task && h("pre", { class: "task", tabindex: "0", "aria-label": "The text as the agent gets it" }, g.task),
      ],
    )
  }

  const rowInner = (r: Row): Drawn =>
    h(
      r.go ? "button" : "div",
      {
        class: `r${r.go ? "" : " still"}`,
        ...(r.go ? { type: "button", onclick: () => follow(r.go!) } : {}),
        "data-m": r.go && "mech" in r.go ? r.go.mech : undefined,
      },
      !!r.num && h("strong", { class: "no" }, r.num),
      !!r.swatch && h("span", { class: `sw ${r.swatch}`, "aria-hidden": "true" }),
      h(
        "span",
        { class: "in" },
        h(
          "span",
          { class: "nr" },
          h("span", { class: "in" }, r.name),
          !!r.still && h("span", { class: "sk", role: "img", "aria-label": "Description not changed" }, "!"),
          r.percent !== undefined && h("span", { class: "pct" }, percent(Math.round(r.percent))),
        ),
        !!r.note && h("span", { class: "note" }, r.note),
        !!r.sub && h("span", { class: "sub" }, r.sub),
        r.percent !== undefined &&
          h(
            "span",
            { class: "trk", "aria-hidden": "true" },
            h("span", { class: "bar", style: `width:${Math.max(1, Math.round(r.percent * 10) / 10)}%` }),
          ),
      ),
    )

  const row = (r: Row): Drawn =>
    !r.acts?.length
      ? rowInner(r)
      : h(
          "div",
          { class: "row-wrap" },
          rowInner(r),
          h(
            "span",
            { class: "row-acts" },
            r.acts.map((a) =>
              h(
                "button",
                {
                  key: `${a.words} ${JSON.stringify(a.deed)}`,
                  type: "button",
                  class: "row-act",
                  "aria-label":
                    a.words === "↑"
                      ? `Move ${r.name} up`
                      : a.words === "↓"
                        ? `Move ${r.name} down`
                        : a.words === "×"
                          ? `Remove ${r.name}`
                          : a.words,
                  onclick: (e: MouseEvent) => act(a.deed, e.currentTarget as HTMLElement),
                },
                a.words,
              ),
            ),
          ),
        )

  // Which draft answered a comment is worth knowing when that draft is no longer here to say it.
  const fates = fatesOf(P, store.talk.remarks)
  const answered = (r: Remark) => {
    const f = fates.get(r.id)
    return f?.k === "answered" ? f.by : r.answered
  }
  if (store.talk.remarks.some((r) => answered(r) !== r.answered))
    store.change((talk) => {
      for (const r of talk.remarks) {
        const by = answered(r)
        if (by !== undefined) r.answered = by
      }
    })
  addEventListener("storage", (e) => {
    if (!app.isConnected || (e.key !== store.key && e.key !== null)) return
    store.again()
    draw()
  })

  draw()
  if (page.work.live) {
    void fetchTasks(true)
    if (typeof EventSource === "function") {
      const es = new EventSource("/api/events")
      const alive = () => {
        if (app.isConnected) return true
        es.close()
        return false
      }
      es.onopen = () => {
        if (!alive() || !page.work.live) return
        page.work.live.connected = true
        draw()
      }
      es.addEventListener("ready", () => {
        if (!alive() || !page.work.live) return
        page.work.live.connected = true
        draw()
      })
      es.addEventListener("overview", () => {
        if (!alive() || !page.work.live) return
        void fetchOverview(page.work.live.source)
      })
      es.addEventListener("tasks", () => {
        if (!alive()) return
        void fetchTasks(false)
      })
      es.onerror = () => {
        if (!alive() || !page.work.live) return
        page.work.live.connected = false
        draw()
      }
    }
  }
  app.addEventListener("focusin", onFocus)
  app.addEventListener("focusout", onFocus)
  document.addEventListener("keydown", onKey)
  addEventListener("pointermove", onMove)
  addEventListener("pointerup", onRelease)
  addEventListener("pointercancel", onRelease)
  addEventListener(
    "popstate",
    () => app.isConnected && set({ past: [], pair: undefined, lit: undefined, ...opening(P, location.hash) }, true),
  )
  addEventListener("resize", () => app.isConnected && draw())
  document.fonts.ready.then(draw, () => {})
}

/** The words above the wall: what is shown, and how fresh it is. */
export function headline(P: Overview, pair: Pair | undefined, after: boolean, now = Date.now()): [string, string] {
  const c = changeOf(P, pair)
  const step = stepOf(P, pair)
  if (pair && "local" in pair) {
    if (after) return ["Your local working tree.", `In colour, what changed compared to ${P.main.name}.`]
    return [`The game in ${P.main.name}.`, ""]
  }
  if (c && after)
    return [
      `With #${c.number}, which isn’t in the game.`,
      c.on.length > 0 ? "In colour, what it adds to those it builds on." : "In colour, what it changes.",
    ]
  if (c && c.on.length > 0) return [`With ${c.on.map((n) => `#${n}`).join(" and ")}, which it builds on.`, ""]
  if (step)
    return [
      `The game on ${day(step.at)}, ${after ? "after" : "before"} ${step.number !== undefined ? `#${step.number}` : "this"} went in.`,
      after ? "In colour, what it changed." : step.compared.told ? "" : "The states shown are mostly today’s.",
    ]
  if (pair && "since" in pair && !after)
    return [`The game on ${day(P.since!.at)}.`, P.since!.compared.told ? "" : "The states shown are mostly today’s."]
  if (pair && after) return ["The game as it is now.", `In colour, what changed since ${day(P.since!.at)}.`]
  if (P.source === "local") {
    const branch = P.local?.branch ?? P.main.name
    return [
      `Working tree (${branch}).`,
      `${P.local?.dirty ? "Uncommitted edits present. " : ""}Read ${clock(P.made)}.`,
    ]
  }
  const old = Math.floor((now - Date.parse(P.made)) / DAY)
  const read =
    P.stale !== undefined
      ? `It may be out of date: ${P.stale}.`
      : old >= 1
        ? `This page was made ${some(old, "day", "days")} ago. Make it again to see what has gone in since.`
        : `Read ${day(P.made) === day(P.main.at) ? "" : `${day(P.made)}, `}${clock(P.made)}.`
  return ["The game as it is now.", `In ${P.main.name} since ${day(P.main.at)}, ${clock(P.main.at)}. ${read}`]
}

/** What stands on the two buttons, Before and After. */
export function sidesOf(P: Overview, pair: Pair): [small: string, name: string][] {
  if ("local" in pair)
    return [
      ["Before", P.main.name],
      ["After", P.local?.branch ? `Local (${P.local.branch})` : "Local"],
    ]
  const c = changeOf(P, pair)
  if (c)
    return [
      ["Before", c.on.length > 0 ? "What it builds on" : "Now"],
      ["After", `#${c.number}`],
    ]
  const step = stepOf(P, pair)
  if (step)
    return [
      ["Before", `Without ${step.number !== undefined ? `#${step.number}` : "it"}`],
      ["After", `With ${step.number !== undefined ? `#${step.number}` : "it"}`],
    ]
  return [
    [P.since!.looked ? "Before, last looked" : "Before", brief(P.since!.at)],
    ["After", "Now"],
  ]
}

/** Where the page opens, from the end of its address, so that a reload and a bookmark keep their place. */
export function opening(P: Overview, hash: string): Look {
  const at: Look = { view: { k: "wall" }, after: true, q: "" }
  const words = new URLSearchParams(hash.replace(/^#/, ""))
  const change = Number(words.get("change"))
  const step = words.get("step") ?? ""
  const pair: Pair | undefined = P.changes.some((c) => c.number === change)
    ? { change }
    : P.steps.some((s) => s.id === step)
      ? { step }
      : words.has("local") && P.local
        ? { local: true }
        : words.has("since") && P.since
          ? { since: true }
          : undefined
  const id = words.get("mechanic")
  const plan = words.get("plan")
  const view = words.get("view")
  const state = words.get("state")
  const lit = state !== null && Object.hasOwn(LITS, state) ? (state as Lit) : undefined
  if (pair) Object.assign(at, { pair, view: { k: "cmp" }, ...(words.get("side") === "before" ? { after: false } : {}) })
  if (id !== null && layOut(P, comparedOf(P, pair)).M[id]) return { ...at, view: { k: "mech", id } }
  if (plan !== null && (P.plans?.[plan] || comparedOf(P, pair)?.planDiffs?.[plan])) return { ...at, view: { k: "plan", path: plan } }
  const q = words.get("find")
  if (q || lit) return { ...at, ...(q ? { q } : {}), ...(lit ? { lit } : {}), view: { k: "results" } }
  if (view === "comments") return { ...at, view: { k: "talk" } }
  if (view === "work") return { ...at, view: { k: "work" } }
  if (view === "next" || view === "changes" || view === "check" || view === "wrong" || (view === "wall" && pair))
    return { ...at, view: { k: view } }
  return at
}
export function hashOf(at: Look): string {
  const words = new URLSearchParams()
  if (at.pair && "change" in at.pair) words.set("change", String(at.pair.change))
  if (at.pair && "step" in at.pair) words.set("step", at.pair.step)
  if (at.pair && "local" in at.pair) words.set("local", "")
  if (at.pair && "since" in at.pair) words.set("since", "")
  if (at.pair && !at.after) words.set("side", "before")
  if (at.view.k === "mech") words.set("mechanic", at.view.id)
  if (at.view.k === "plan") words.set("plan", at.view.path)
  if (at.view.k === "results" && at.q) words.set("find", at.q)
  if (at.view.k === "results" && at.lit) words.set("state", at.lit)
  if (at.view.k === "talk") words.set("view", "comments")
  if (at.view.k === "work") words.set("view", "work")
  if (["next", "changes", "check", "wrong"].includes(at.view.k) || (at.view.k === "wall" && at.pair)) words.set("view", at.view.k)
  const all = words.toString()
  return all === "" ? "" : `#${all}`
}
