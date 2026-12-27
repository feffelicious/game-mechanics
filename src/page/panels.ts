/** What the lists beside the wall and the card of a note say, as data: a heading and groups of words, points and rows. No page. */
import type { Change, Compared, Mech, Overview, PlanBlock, PlanDiff, PlanDoc, Step } from "../overview/types.ts"
import { excerpt, paired, reworded, type Piece } from "./diff.ts"
import { inState, saidOf, search } from "./find.ts"
import { areaName, mechAt, paintOf, side, type Layout, type Tile } from "./map.ts"
import type { Talk, Target, TaskDeliveryView, TaskIntentView, TaskView } from "./talk.ts"
import {
  begins,
  bits,
  BRIEF,
  capital,
  day,
  dayAndYear,
  digits,
  firstSentence,
  hasGap,
  inWords,
  listed,
  LITS,
  missing,
  outside,
  percent,
  plain,
  planName,
  plural,
  share,
  shortPath,
  some,
  type Bit,
  type Go,
  type Lit,
} from "./words.ts"

/** The two versions compared: an open change, local working tree, everything since the last look, or one thing that went in. */
export type Pair = { change: number } | { since: true } | { step: string } | { local: true }
export type View =
  | { k: "wall" | "next" | "changes" | "talk" | "results" | "cmp" | "check" | "wrong" }
  | { k: "mech"; id: string }
  | { k: "plan"; path: string }

/** What is copied for an agent: some comments, by their ids, or the owner's agreement to a draft. */
export type Parcel = { ids: string[] } | { agree: number }
/** What a button about comments, safe local edits, or unified workbench tasks does. */
export type Deed =
  | { do: "copy" | "copied"; what: Parcel }
  | { do: "copyBackup" }
  | { do: "edit" | "remove"; id: string }
  | { do: "clear"; ids: string[] }
  | { do: "back"; ids: string[] }
  | { do: "say"; to: Target; words: string }
  | { do: "write" | "leave"; key: string }
  | { do: "disagree"; change: number }
  | { do: "setAgreed"; id: string; date: string | null }
  | { do: "moveRoadmap"; index: number; delta: -1 | 1 }
  | { do: "createIdea" }
  | { do: "startTask"; intent: TaskIntentView; note?: string; pull?: number }
  | { do: "addTaskNote"; note: string }
  | { do: "sendTask" }
  | { do: "copyTask" }
  | { do: "answerTask"; taskId: string; questionId: string; answer: string }
  | { do: "agreeTask"; taskId: string; resend?: boolean }
  | { do: "replyTask"; taskId: string; cancel?: boolean }
  | { do: "toggleRemark"; id: string }
/** `on`: one of a few to choose from, and whether it is chosen. */
export type Act = { words: string; deed: Deed; on?: boolean }
/** A place to write. `edit`: the comment that is being changed. */
export type Field = { key: string; to: Target; words: string; label: string; button: string; edit?: string; closes?: boolean }
/** A comment in its bubble, with whose it is and what can be done with it. */
export type Said = { id?: string; lead?: string; words: string; acts?: Act[]; field?: Field; include?: boolean }

export type Row = {
  name: string
  note?: string
  /** A smaller line under the note. */
  sub?: string
  /** What was rewritten, under the row. */
  quote?: Bit[][]
  num?: string
  swatch?: string
  /** Marked "!": its code changed and its description didn't. */
  still?: boolean
  /** Its part of the change, in per cent and drawn as a bar. */
  percent?: number
  /** Without one it is only read. */
  go?: Go
  /** Optional inline row actions (e.g. reorder buttons in live local mode). */
  acts?: Act[]
}
/** Rich plan block ready for rendering (paragraphs, ordered/nested/checkbox list items, preformatted code/tables). */
export type PlanItem =
  | { k: "p"; bits: Bit[]; is?: "del" | "ins" }
  | { k: "li"; bits: Bit[]; depth: number; num?: string; checked?: boolean; wasMark?: string; is?: "del" | "ins" }
  | { k: "pre"; pieces: Piece[]; lang?: string; table?: true; is?: "del" | "ins" }
export type Group = {
  title?: string
  swatch?: string
  flag?: string
  look?: "bad" | "first" | "hit" | "edited" | "own" | "ruled" | "under"
  /** Tells it from the others while they come and go around it. */
  id?: string
  /** Where the heading leads. */
  go?: Go
  /** What it is, for who puts more between the groups: what the mechanic's file says, or what the comparison did to it. */
  part?: "file" | "happened"
  said?: Said[]
  /** The heading went, or came. */
  is?: "del" | "ins"
  /** Shown only when its heading is pressed. */
  fold?: "changes" | "more" | "task" | "again" | "done" | "backup" | "idea" | "tasksDone" | "connect"
  text?: Bit[][]
  blocks?: PlanItem[]
  points?: Bit[][]
  rows?: Row[]
  quote?: Bit[]
  end?: string
  more?: { words: string; go: Go }
  acts?: Act[]
  field?: Field
  /** The one thing to do here, as a button of its own. */
  main?: Act
  /** A text to be copied, letter by letter. */
  task?: string
}
export type Panel = { title: string; meta?: string; swatch?: string; groups: Group[] }

/** Live server + unified workbench state (present only when served by `mechanics serve`). */
export type LiveState = {
  source: "main" | "local"
  branch: string
  folder: string
  connected: boolean
  mcpUrl?: string
  agentConnected?: boolean
  eventSubscriberActive?: boolean
  tasks: TaskView[]
  composer: {
    intent: TaskIntentView
    delivery: TaskDeliveryView
    deliveryPinned: boolean
    notes: string[]
    pull?: number
    instructions: string
    excludedRemarks: string[]
  }
  answers: Record<string, string>
  replies: Record<string, string>
  idea: { name: string; area: string; desc: string }
  busy?: string
  notice?: string
  error?: string
}

/** What is on the page. */
export type Shown = {
  P: Overview
  g: Layout
  pair?: Pair
  /** Whether After is shown, and not Before. */
  after: boolean
  /** Whether a long list is shown whole. */
  all: boolean
  /** Whether a rewritten text is shown without what was taken out. */
  clean?: boolean
  q: string
  lit?: Lit
  talk?: Speech
  live?: LiveState
  /** A draft's own words, which stand before what any change says. */
  lead?: { title: string; meta: string; groups: Group[]; covered: ReadonlySet<string> }
}
/** The comments, as the page has them. */
export type Speech = {
  talk: Talk
  kept: boolean
  /** The fields that were opened. */
  writing: ReadonlySet<string>
  /** What was copied last, and whether the browser let it. */
  copied?: { what: string; ok: boolean }
  /** Feedback from the last backup restore attempt. */
  restored?: string
  /** In-memory paste buffer for restoring a backup without polluting localStorage. */
  restoreWords?: string
}

export const changeOf = (P: Overview, pair?: Pair): Change | undefined =>
  pair && "change" in pair ? P.changes.find((c) => c.number === pair.change) : undefined
export const stepOf = (P: Overview, pair?: Pair): Step | undefined =>
  pair && "step" in pair ? P.steps.find((s) => s.id === pair.step) : undefined
export const comparedOf = (P: Overview, pair?: Pair): Compared<Mech | number> | undefined =>
  pair && "local" in pair
    ? P.local?.compared
    : (pair && "since" in pair ? P.since : (changeOf(P, pair) ?? stepOf(P, pair)))?.compared
export const canEditLocal = (s: Shown): boolean => s.live?.source === "local" && !s.pair
/** Zero-based row indices where each reorderable entry in the first roadmap list starts (one entry may span multiple mechanic rows). */
export const roadmapEntryStarts = (roadmap: Overview["roadmap"]): number[] =>
  roadmap.flatMap((r, i) =>
    (r.list ?? 0) === 0 && (i === 0 || (roadmap[i - 1]!.list ?? 0) !== 0 || roadmap[i - 1]!.number !== r.number) ? [i] : [],
  )

const ownPlan = (P: Overview, path: string): PlanDoc | undefined =>
  P.plans && Object.hasOwn(P.plans, path) ? P.plans[path] : undefined
const resolvePlan = (P: Overview, ref: PlanDoc | number | undefined): PlanDoc | undefined =>
  typeof ref === "number" ? P.planPool?.[ref] : ref
const ownPlanDiff = (P: Overview, D: Compared<Mech | number> | undefined, path: string): PlanDiff | undefined => {
  const raw = D?.planDiffs && Object.hasOwn(D.planDiffs, path) ? D.planDiffs[path] : undefined
  if (!raw) return undefined
  const before = resolvePlan(P, raw.before)
  const after = resolvePlan(P, raw.after)
  return { ...(before ? { before } : {}), ...(after ? { after } : {}) }
}

const LONG = 8
/** From this many per cent of a change, a mechanic is a large part of it (the same as in overview/compare.ts). */
export const MUCH_ = 10
/** A mechanic's own part of the changed lines, in whole per cent. */
export const shareOf = (D: Compared<Mech | number>, id: string) => (D.size[id] ? share(D.size[id].share, D.lines) : undefined)
export const x = (words: string): Bit[] => [{ x: words }]
const stateName = (m: Tile) => LITS[m.state][0]
/** A mechanic's look: its state as a pattern, and a corner for known gaps. */
export const lookOf = (m: Tile) => (m.gone ? "s-none" : `s-${m.state}${hasGap(m) ? " gap" : ""}`)
export const swatchOf = (P: Overview, m: Tile) => (m.gone ? "s-none" : `${paintOf(P, m.area)} ${lookOf(m)}`)
const line = (P: Overview, g: Layout, id: string, note?: string, num?: string): Row => ({
  name: g.M[id]!.name,
  swatch: swatchOf(P, g.M[id]!),
  go: { mech: id },
  ...(note ? { note } : {}),
  ...(num ? { num } : {}),
})
const more = (n: number, words: string) => (n > 0 ? { end: `And ${digits(n)} ${words}` } : {})
/** Only what has something in it. */
export const groups = (...all: (Group | false | undefined)[]) => all.filter((g): g is Group => !!g)

function nextPanel(s: Shown): Panel {
  const { P, g, live } = s
  const waitsFor = (id: string) => g.M[id]!.needs.filter((n) => g.M[n] && g.M[n].state !== "live").map((n) => g.M[n]!.name)
  const editable = canEditLocal(s)
  const starts = roadmapEntryStarts(P.roadmap)
  const reorderActs = (rowIndex: number): Act[] | undefined => {
    if (!editable || starts.length < 2) return undefined
    const idx = starts.indexOf(rowIndex)
    if (idx < 0) return undefined
    const out: Act[] = []
    if (idx > 0) out.push({ words: "↑", deed: { do: "moveRoadmap", index: idx, delta: -1 } })
    if (idx < starts.length - 1) out.push({ words: "↓", deed: { do: "moveRoadmap", index: idx, delta: 1 } })
    return out
  }
  const rows = P.roadmap.map((r, i): Row => {
    const isFirst =
      i === 0 || (P.roadmap[i - 1]!.list ?? 0) !== (r.list ?? 0) || P.roadmap[i - 1]!.number !== r.number
    const num = isFirst ? String(r.number) : " "
    const acts = isFirst ? reorderActs(i) : undefined
    const m = r.id !== undefined ? g.M[r.id] : undefined
    if (!m) return { name: r.title ?? r.id ?? "", note: r.note, num, ...(acts ? { acts } : {}) }
    const waits = waitsFor(r.id!)
    const agreed = m.agreed !== undefined ? `Agreed ${day(m.agreed)}.` : ""
    return {
      ...line(P, g, r.id!, [r.note || agreed, waits.length > 0 ? `Waits for ${listed(waits)}.` : ""].filter(Boolean).join(" "), num),
      ...(acts ? { acts } : {}),
    }
  })
  return {
    title: "What comes next",
    meta: rows.length > 0 ? "In the order set in the roadmap file" : "Nothing is on the roadmap",
    groups: groups(
      rows.length > 0 && {
        rows,
        ...(live && !editable ? { end: `Switch to Local (${live.branch}) to reorder the roadmap.` } : {}),
      },
      ...P.todo.map((t) => ({ title: t.title || "Also", points: t.points.map((p) => bits(P, p)) })),
      editable && {
        id: "new-idea-box",
        title: "+ Add a new idea file",
        fold: "idea",
        look: "ruled",
        text: [bits(P, `Creates a new \`idea\` file directly in \`${P.folder}/\`.`)],
      },
    ),
  }
}

const NOTICE: [Change["notice"], string, string?][] = [
  ["now", "Players will notice"],
  ["unsaid", "Doesn’t say what players will notice", "These change the game’s code, and the pull request has no section about players."],
  ["later", "Players notice nothing yet"],
  ["none", "No game code"],
]

/** Whether no mechanic names its code, as in a prototype. Then only their files tell which of them a change is about. */
const unsorted = (P: Overview) => Object.values(P.mechanics).every((m) => m.code.length === 0)

function changesPanel({ P }: Shown): Panel {
  const row = (c: Change): Row => {
    const n = Object.keys(c.compared.size).length
    const sub = [
      `#${c.number}`,
      c.draft && "draft",
      n > 0 ? `code of ${some(n, "mechanic", "mechanics")}` : c.compared.files > 0 && !unsorted(P) && "only code no mechanic owns",
      c.answers && c.answers.comments.length > 0 && `answers ${some(c.answers.comments.length, "comment", "comments")}`,
      c.conflicts.length > 0 && "conflicts",
      c.breaks.length > 0 && "check fails",
    ]
    const lead = c.notice === "now" ? firstSentence(c.says!.text[0] ?? c.says!.points[0] ?? "") : ""
    return { name: c.title, sub: sub.filter(Boolean).join(", "), go: { change: c.number }, ...(lead ? { note: lead } : {}) }
  }
  return {
    title:
      P.changesMissing !== undefined && P.changes.length === 0 ? "Open changes" : some(P.changes.length, "open change", "open changes"),
    ...(P.changesMissing !== undefined ? { meta: P.changesMissing } : {}),
    groups: NOTICE.map(([notice, title, why]) => ({ title, why, rows: P.changes.filter((c) => c.notice === notice).map(row) }))
      .filter((p) => p.rows.length > 0)
      .map((p) => ({ title: `${p.title} (${p.rows.length})`, rows: p.rows, ...(p.why && !P.blind ? { text: [x(p.why)] } : {}) })),
  }
}

function resultsPanel(s: Shown): Panel {
  const { P, g, q, lit, all } = s
  const hasQ = q.trim().length > 1
  if (lit && !hasQ) {
    const ids = inState(g, lit)
    const note = (id: string) => {
      const m = g.M[id]!
      const gap = missing(m).flatMap((p) => [...p.points, ...p.text])[0]
      return firstSentence((lit === "gaps" ? gap : m.text[0]) ?? "")
    }
    return {
      title: `${LITS[lit][0]}: ${ids.length || "none"}`,
      meta: LITS[lit][1],
      groups: [ids.length > 0 ? { rows: ids.map((id) => line(P, g, id, note(id))) } : { text: [x("Nothing is in this state now.")] }],
    }
  }
  const found = search(P, g, q)
  const { stems, loose } = found
  if (stems.length === 0) return nextPanel(s)
  const allowed = lit ? new Set(inState(g, lit)) : undefined
  const ids = allowed ? found.ids.filter((id) => allowed.has(id)) : found.ids
  const asked = `“${q.trim()}”`
  if (ids.length === 0) {
    return {
      title: lit
        ? `${asked} among ${LITS[lit][0].toLowerCase()}: none`
        : `No mechanic uses the word${stems.length > 1 ? "s" : ""} ${asked}`,
      groups: [
        {
          text: [
            x(
              lit
                ? "Nothing in this state matches those words."
                : "It may still be in the game, planned or dropped under another name. Names, descriptions, code paths and switches are searched.",
            ),
            ...(!lit ? [x("Try another word for it, or look on the wall: nothing is greyed there.")] : []),
          ],
          ...(lit ? { more: { words: "Search all states", go: { clearLit: true } as Go } } : {}),
        },
      ],
    }
  }
  const top = all ? ids : ids.slice(0, 12)
  const meta =
    found.kind === "code"
      ? "Matched in code paths or switches."
      : found.kind === "part"
        ? "No word begins with that. These contain it."
        : loose
          ? "These have some of them."
          : undefined
  return {
    title: lit
      ? `${asked} among ${LITS[lit][0].toLowerCase()}: ${ids.length}`
      : loose
        ? "Nothing has all of those words"
        : `${asked} is in ${some(ids.length, "mechanic", "mechanics")}`,
    ...(meta !== undefined ? { meta } : {}),
    groups: groups(
      ...top.map((id): Group => {
        const m = g.M[id]!
        const isFallback = found.kind === "code" || found.kind === "part"
        const lines = isFallback
          ? (found.why?.[id] ?? [])
          : saidOf(m)
              .flatMap((t) => t.split(/(?<=[.!?])\s+/))
              .filter((t) => stems.some((stem) => begins(t, stem)))
        return {
          look: "hit",
          rows: [line(P, g, id, `${stateName(m)}, in ${areaName(P, m.area)}`)],
          ...(lines.length > 0 ? { quote: bits(P, lines.slice(0, 2).join(" "), stems, g.M, found.kind === "part") } : {}),
        }
      }),
      ids.length > top.length && {
        end: `And ${digits(ids.length - top.length)} more, in colour on the wall.`,
        more: { words: `Show all ${ids.length}`, go: { all: true } as Go },
      },
    ),
  }
}

// ── What changed in a mechanic's file ───────────────────────────────────────────────────────────────────────────────
/** Two versions of one part of a file. `was` and `is` are missing where that side doesn't have it. */
type Part = { title?: string; text: Piece[][]; points: Piece[][]; edited: boolean; is?: "del" | "ins" }
type Rewrite = { parts: Part[]; came: string[]; went: string[]; edited: boolean }

/** A text that says the same keeps its links and its bold words; only one that was rewritten is shown word by word. */
const laid = (old: string[], now: string[]): { pieces: Piece[][]; edited: boolean } => {
  // How much space stands between two words never shows on a page.
  const words = (s: string) => plain(s).replace(/\s+/g, " ").trim()
  const pairs = paired(old.map(words), now.map(words))
  let k = 0
  const pieces = pairs.map(([a, b]): Piece[] => {
    const raw = b === null ? undefined : now[k++]
    return a === null ? [{ ins: b! }] : b === null ? [{ del: a }] : a === b ? [{ x: raw! }] : reworded(a, b)
  })
  return { pieces, edited: pairs.some(([a, b]) => a !== b) }
}
const rewrites = new WeakMap<Compared<Mech | number>, Map<string, Rewrite | undefined>>()

/** What a comparison did to one mechanic's file, when both sides have it. Worked out once: the page is drawn often. */
export function rewriteOf(P: Overview, D: Compared<Mech | number>, id: string): Rewrite | undefined {
  const known = rewrites.get(D) ?? new Map<string, Rewrite | undefined>()
  rewrites.set(D, known)
  if (!known.has(id)) {
    const was = id in D.before ? mechAt(P, D.before, id) : P.mechanics[id]
    const is = id in D.after ? mechAt(P, D.after, id) : P.mechanics[id]
    known.set(id, D.told && was && is ? rewrite(was, is) : undefined)
  }
  return known.get(id)
}
function rewrite(was: Mech, is: Mech): Rewrite {
  const part = (a: { text: string[]; points: string[] }, b: { text: string[]; points: string[] }, title?: string): Part => {
    const [text, points] = [laid(a.text, b.text), laid(a.points, b.points)]
    return { ...(title !== undefined ? { title } : {}), text: text.pieces, points: points.pieces, edited: text.edited || points.edited }
  }
  const none = { text: [], points: [] }
  const parts = [part(was, is)]
  // Sections go together by their titles. One that went stands before the one that followed it.
  const left = [...was.sections]
  const gone = (n: number) => left.splice(0, n).forEach((s) => parts.push({ ...part(s, none, s.title), edited: true, is: "del" }))
  is.sections.forEach((s, k) => {
    const at = left.findIndex((o) => o.title === s.title)
    if (at < 0) return void parts.push({ ...part(none, s, s.title), edited: true, is: "ins" })
    // What stands before it in the old file and comes later in the new one isn't gone, only moved.
    const before = left.slice(0, at)
    const later = is.sections.slice(k + 1).map((o) => o.title)
    const same = left[at]!
    const moved = before.filter((o) => later.includes(o.title))
    left.splice(0, at + 1, ...before.filter((o) => !moved.includes(o)))
    gone(before.length - moved.length)
    left.unshift(...moved)
    parts.push(part(same, s, s.title))
  })
  gone(left.length)
  const came = is.needs.filter((n) => !was.needs.includes(n))
  const went = was.needs.filter((n) => !is.needs.includes(n))
  return { parts, came, went, edited: parts.some((p) => p.edited) }
}
/** The space before a word that went or came is left bare: only the words are struck through or underlined. */
const signed = (words: string, is: "del" | "ins"): Bit[] => {
  if (words.trim() === "") return [{ x: words, is }]
  const gap = /^\s*/.exec(words)![0]
  return [...(gap ? x(gap) : []), { x: words.slice(gap.length), is }]
}
const asBits = (P: Overview, pieces: Piece[], there?: object): Bit[] =>
  pieces.flatMap((p, k): Bit[] => {
    if ("del" in p) return signed(p.del, "del")
    if ("x" in p) return pieces.length === 1 ? bits(P, p.x, [], there) : x(p.x)
    const was = pieces[k - 1]
    return [...(was && "del" in was && !/^\s/.test(p.ins) ? x(" ") : []), ...signed(p.ins, "ins")]
  })
const nameIn = (P: Overview, D: Compared<Mech | number>, id: string) =>
  (mechAt(P, D.after, id) ?? mechAt(P, D.before, id) ?? P.mechanics[id])?.name ?? id

/** What can be edited in a file besides its text and its sections (overview/compare.ts). */
const OTHERWISE = ["name", "what it needs", "the day it was agreed"]
/** What was rewritten in one file, in short, for the list of what a change does. */
function rewrittenIn(P: Overview, D: Compared<Mech | number>, id: string): Bit[][] {
  const r = rewriteOf(P, D, id)
  if (!r) return []
  const out = r.parts.flatMap((part) =>
    [...part.text, ...part.points]
      .filter((pieces) => pieces.some((p) => !("x" in p)))
      .map((pieces, k): Bit[] => [...(k === 0 && part.title !== undefined ? x(`${part.title}: `) : []), ...asBits(P, excerpt(pieces))]),
  )
  const need = (ids: string[], is: "del" | "ins") => ids.flatMap((n): Bit[] => [...x(" "), { x: nameIn(P, D, n), is }])
  if (r.came.length + r.went.length > 0) out.push([...x("Needs:"), ...need(r.went, "del"), ...need(r.came, "ins")])
  const s = D.stated.find((t) => t.id === id)
  return out.length === 0 && s?.edited?.some((e) => !OTHERWISE.includes(e)) ? [x("Only its links or formatting.")] : out
}

// ── A note picked up ────────────────────────────────────────────────────────────────────────────────────────────────
/** What the comparison says happened to one mechanic, as the first group of its card. */
function happened({ P, g, pair, clean }: Shown, D: Compared<Mech | number>, id: string): Group {
  const mark = D.mark[id]
  const c = changeOf(P, pair)
  const s = D.stated.find((t) => t.id === id)
  const r = rewriteOf(P, D, id)
  const text: string[] = []
  if (s?.how === "added") text.push(c ? "The author adds this mechanic." : "This mechanic was added.")
  if (s?.how === "state") text.push(`${c ? "The author moves it" : "It went"} from ${LITS[s.was!][0]} to ${stateName(g.M[id]!)}.`)
  if (s?.edited?.includes("text")) text.push(c ? "The author rewrote the description." : "The description was rewritten.")
  const was = id in D.before ? mechAt(P, D.before, id) : P.mechanics[id]
  if (s?.edited?.includes("name") && was) text.push(`It was called “${was.name}”.`)
  const others = s?.edited?.filter((e) => !["text", "name", "what it needs"].includes(e)) ?? []
  if (others.length > 0) text.push(`${c ? "The author edited" : "Edited"}: ${listed(others)}.`)
  if (r && r.came.length > 0) text.push(`It now also needs ${listed(r.came.map((n) => nameIn(P, D, n)))}.`)
  if (r && r.went.length > 0) text.push(`It no longer needs ${listed(r.went.map((n) => nameIn(P, D, n)))}.`)
  if (D.plans.includes(id)) text.push(`${c ? "The author edited its plan" : "Its plan was edited"}. That changes nothing in the game yet.`)
  if (D.appeared.includes(id)) text.push("It is new. None of its code existed before.")
  else if (D.flipped[id]) text.push(`Its switch was turned ${D.flipped[id]}.`)
  const size = D.size[id]
  if (size && !D.appeared.includes(id))
    text.push(
      `Its code${s?.how === "added" ? "" : " changed"}: ${inWords(size)}. Its own share is ${percent(shareOf(D, id)!)} of ${c ? "the change" : "all changed lines"}.`,
    )
  if (mark === "may") text.push(`Not changed itself. It relies on ${listed(reliesOn(D, g.M, id))}, so it might be affected.`)
  if (text.length === 0) text.push(c ? "Not touched." : "Nothing about it changed.")
  const editedPlans = g.M[id]!.plans.flatMap((p): Row[] => {
    const d = ownPlanDiff(P, D, p)
    if (!d) return []
    return [
      {
        name: d.after?.title ?? d.before?.title ?? planName(p),
        note: !d.before ? "Plan added" : !d.after ? "Plan removed" : "Plan edited — click to read diff",
        go: { plan: p },
      },
    ]
  })
  const steps = pair && "since" in pair ? P.steps.filter((t) => t.compared.size[id] || t.compared.stated.some((q) => q.id === id)) : []
  return {
    title: spanOf(P, pair!),
    look: "first",
    part: "happened",
    ...(D.still.includes(id) ? { flag: "Its description didn’t change, so check that it is still true." } : {}),
    text: text.map((t) => bits(P, t)),
    rows: [...editedPlans, ...steps.slice(0, 6).map((s) => stepRow(P, s))],
    ...more(steps.length - 6, steps.length === 7 ? "earlier change" : "earlier changes"),
    ...(r?.edited ? { more: { words: clean ? "Show what changed in the text" : "Show only the new text", go: { clean: !clean } } } : {}),
  }
}
const reliesOn = (D: Compared<Mech | number>, M: Record<string, { name: string; needs: string[] }>, id: string) =>
  M[id]!.needs.filter((n) => D.mark[n] && D.mark[n] !== "may" && M[n]).map((n) => M[n]!.name)

/** What a comparison did to a mechanic, as the label on its note: in few words, or `full` for who can't see the rest. */
export function tagOf({ P, g, pair, after }: Shown, id: string, full = false): string {
  const D = comparedOf(P, pair)
  const m = g.M[id]!
  if (m.gone) return m.gone === "out" ? "Removed" : "Not there yet"
  if (!D || !after) return ""
  const s = D.stated.find((t) => t.id === id)
  if (s?.how === "added") return "Added"
  if (s?.how === "state") return full ? `${LITS[s.was!][0]} → ${stateName(m)}` : `${BRIEF[s.was!]} → ${BRIEF[m.state]}`
  if (s)
    return s.edited!.includes("text") ? (full ? "Description rewritten" : "Rewritten") : full ? `Edited: ${listed(s.edited!)}` : "Edited"
  if (D.appeared.includes(id)) return "New"
  if (D.flipped[id]) return `Switched ${D.flipped[id]}`
  return D.plans.includes(id) ? "Plan edited" : ""
}

/** The mechanics a comparison touched, the largest part of it first, for going through them one by one. */
export const changedIn = (g: Layout, D: Compared<Mech | number>) =>
  g.ids.filter((id) => D.mark[id] && D.mark[id] !== "may").sort((a, b) => (D.size[b]?.share ?? 0) - (D.size[a]?.share ?? 0))

/** Where a mechanic is that the version shown doesn't have. */
export function whereabouts({ P, g, pair }: Shown, id: string): string {
  const D = comparedOf(P, pair)
  if (g.M[id]!.gone === "out") return "It is still there in Before."
  return D && side(P, D.after)[id] ? "It is there in After." : "It came later than both of these versions."
}

/** What a mechanic's card says. What it needs and what relies on it stand beside the card, as notes. */
function mechPanel(s: Shown, id: string): Panel {
  const { P, g, pair, after } = s
  const D = comparedOf(P, pair)
  const m = g.M[id]
  const W = (t: string) => bits(P, t, [], g.M)
  if (!m) return { title: "Not in the game", meta: "No version shown here has it.", groups: [] }
  if (m.gone)
    return {
      title: m.name,
      meta: m.gone === "out" ? "Not there any more" : "Not there yet",
      groups: [{ text: [x(whereabouts(s, id))] }],
    }
  const r = D && after && !s.clean ? rewriteOf(P, D, id) : undefined
  const said: Group[] = r?.edited
    ? r.parts.map((p) => ({
        part: "file" as const,
        ...(p.title !== undefined ? { title: p.title } : {}),
        text: p.text.map((t) => asBits(P, t, g.M)),
        points: p.points.map((t) => asBits(P, t, g.M)),
        ...(p.edited ? { look: "edited" as const } : {}),
        ...(p.is ? { is: p.is } : {}),
      }))
    : [
        { part: "file", text: m.text.map(W), points: m.points.map(W) },
        ...m.sections.map((p): Group => ({ part: "file", title: p.title, text: p.text.map(W), points: p.points.map(W) })),
      ]
  const unfinished = ["idea", "planned", "building", "off"].includes(m.state)
  const needs = m.needs.filter((n) => g.M[n])
  const blocking = needs.filter((n) => g.M[n]!.state !== "live")
  const touching = P.changes.flatMap((c): Row[] => {
    const { size, plans, stated } = c.compared
    const what = [size[id] && "its code", stated.some((t) => t.id === id) && "its file", plans.includes(id) && "its plan"].filter(Boolean)
    return what.length > 0 ? [{ name: c.title, note: [`#${c.number}`, ...what].join(", "), go: { change: c.number } }] : []
  })
  const hasPlanInline = (p: string) => !!(ownPlan(P, p) || ownPlanDiff(P, D, p)?.after || ownPlanDiff(P, D, p)?.before)
  const links = [
    ...m.design.map(([words, to]): Bit => ({ k: capital(words), href: outside(P, to) })),
    ...m.plans.map((p): Bit => (hasPlanInline(p) ? { k: planName(p), go: { plan: p } } : { k: planName(p), href: outside(P, p) })),
  ]
  const hasExternal = links.some((l) => "href" in l)
  const read = m.switches.filter((w) => w.value !== undefined).map((w) => `\`${w.name}\``)
  const unread = m.switches.filter((w) => w.value === undefined).map((w) => `\`${w.name}\``)
  const older = D && !D.told && !(after && pair && "since" in pair)
  const sure = [
    older ? `The mechanic files are newer than this, so the words are today’s${read.length > 0 ? "" : ", and so is the state"}.` : "",
    read.length > 0 ? `The state is checked against ${listed(read)} in the code. The description is written by hand.` : "",
    unread.length > 0
      ? `${listed(unread)} ${unread.length === 1 ? "is" : "are"} set outside the code, so the code can’t confirm the state.${read.length === 0 ? " The description is written by hand too." : ""}`
      : "",
    m.switches.length === 0 ? "The state and the description are written by hand. No switch in the code can confirm them." : "",
  ]
  const code = m.code.length > 0
  return {
    title: m.name,
    swatch: lookOf(m),
    meta: `${stateName(m)}, in ${areaName(P, m.area)}${m.agreed !== undefined ? `. Agreed ${dayAndYear(m.agreed)}` : ["planned", "building", "off"].includes(m.state) ? ". No agreed date" : ""}`,
    groups: groups(
      D && after && happened(s, D, id),
      ...said.filter((p) => p.title !== undefined || p.text!.length + p.points!.length > 0),
      unfinished && {
        title: "In the way",
        text: [
          blocking.length > 0
            ? blocking.flatMap((n, k): Bit[] => [
                ...(k > 0 ? x(", ") : []),
                { k: g.M[n]!.name, go: { mech: n } },
                ...x(` (${g.M[n]!.gone ? "not there" : stateName(g.M[n]!).toLowerCase()})`),
              ])
            : x(needs.length > 0 ? "No other mechanic. Everything it needs is live." : "No other mechanic. It needs nothing."),
        ],
      },
      { title: "How sure is this?", text: [W(sure.filter(Boolean).join(" "))] },
      touching.length > 0 && { title: `Open changes that touch it (${touching.length})`, fold: "changes", rows: touching },
      (links.length > 0 || code) && {
        title: links.length === 0 ? "Where its code is" : code ? "Read more, and where its code is" : "Read more",
        fold: "more",
        points: links.map((l) => [l]),
        end: [hasExternal && "External links open outside this page.", code && `Code: ${m.code.join(", ")}`].filter(Boolean).join(" "),
      },
    ),
  }
}

/** What is compared, as a heading. */
export function spanOf(P: Overview, pair: Pair): string {
  if ("local" in pair) return `Local (${P.local?.branch ?? "working tree"})`
  if ("change" in pair) return `With #${pair.change}`
  const step = stepOf(P, pair)
  if (step) return step.number !== undefined ? `In #${step.number}` : `On ${day(step.at)}`
  return P.since?.looked ? `Since you last looked, ${day(P.since.at)}` : `Since ${day(P.since!.at)}`
}

function stepRow(P: Overview, s: Step): Row {
  const n = Object.keys(s.compared.size).length
  const { files, lines } = s.compared
  const code = P.blind
    ? ""
    : files > 0 && unsorted(P)
      ? some(lines, "line of code", "lines of code")
      : n > 0
        ? `code of ${some(n, "mechanic", "mechanics")}`
        : files > 0
          ? "code of no mechanic"
          : "no game code"
  return { name: s.title, note: [s.number !== undefined && `#${s.number}`, day(s.at), code].filter(Boolean).join(", "), go: { step: s.id } }
}

/** Switches and numbers that came, went or were set to something else. */
function facts(D: Compared<Mech | number>): string[] {
  const isSwitch = (v: Compared["values"][number]) => [v.was, v.is].some((s) => s === "true" || s === "false")
  const set = (v?: string) => (v === "true" ? "on" : v === "false" ? "off" : v)
  const short = (v?: string) => v !== undefined && v.length <= 40
  const out: string[] = []
  const numbers = D.values.filter((v) => !isSwitch(v) && v.was !== undefined && v.is !== undefined)
  for (const v of D.values.filter(isSwitch)) {
    out.push(
      v.how === "new"
        ? `New ${v.what}: \`${v.name}\`, ${set(v.is)}`
        : v.how === "gone"
          ? `The ${v.what} \`${v.name}\` is gone (it was ${set(v.was)})`
          : `\`${v.name}\`: ${set(v.was)} → ${set(v.is)}`,
    )
  }
  for (const v of numbers.slice(0, 5))
    out.push(short(v.was) && short(v.is) ? `\`${v.name}\`: ${v.was} → ${v.is}` : `\`${v.name}\` was changed`)
  if (numbers.length > 5) out.push(`${some(numbers.length - 5, "more value", "more values")} changed`)
  // The rest only came or went: named when they are few, else counted by what they are.
  const rest = D.values.filter((v) => !isSwitch(v) && !numbers.includes(v))
  for (const what of new Set(rest.map((v) => v.what))) {
    for (const how of ["new", "gone"] as const) {
      const here = rest.filter((v) => v.what === what && v.how === how)
      if (here.length === 0) continue
      const which = here.length <= 3 ? `: ${listed(here.map((v) => `\`${v.name}\``))}` : ""
      out.push(
        `${some(here.length, `${how === "new" ? "new " : ""}${what}`, `${how === "new" ? "new " : ""}${plural(what)}`)}${how === "gone" ? " gone" : ""}${which}`,
      )
    }
  }
  return out
}

/** What the author did to a mechanic's file, in a few words. `to`: the game with it in. */
export const statedAs = (s: Compared["stated"][number], to: Record<string, Mech>) =>
  s.how === "added"
    ? `Added, ${LITS[to[s.id]!.state][0].toLowerCase()}`
    : s.how === "removed"
      ? "Removed"
      : s.how === "state"
        ? `${LITS[s.was!][0]} → ${LITS[to[s.id]!.state][0]}`
        : s.edited!.includes("text")
          ? "Description rewritten"
          : `Edited: ${listed(s.edited!)}`

function comparePanel({ P, g, pair, all, lead, live }: Shown): Panel {
  const D = comparedOf(P, pair)!
  const c = changeOf(P, pair)
  const step = stepOf(P, pair)
  const since = !c && !step
  const W = (t: string) => bits(P, t, [], g.M)
  const to = side(P, D.after)
  const both = { ...side(P, D.before), ...to }
  const row = (id: string, note: string): Row => ({ name: both[id]!.name, note, swatch: swatchOf(P, both[id]!), go: { mech: id } })
  const files = (f: string[]) => `${f.slice(0, 2).map(shortPath).join(", ")}${f.length > 2 ? ` and ${f.length - 2} more` : ""}`

  // ── What the author says ──────────────────────────────────────────────────────────────────────────────────────────
  const says: Group | false =
    c !== undefined &&
    (c.says
      ? {
          title: c.says.title,
          text: c.says.text.slice(0, 2).map(W),
          points: c.says.points.slice(0, 3).map(W),
          ...more(Math.max(0, c.says.text.length - 2) + Math.max(0, c.says.points.length - 3), "more in the pull request"),
        }
      : {
          title: "What changes for players",
          text: [x(`The pull request doesn’t say.${D.files > 0 || P.blind ? "" : " It changes no game code."}`)],
        })

  // ── What went in ──────────────────────────────────────────────────────────────────────────────────────────────────
  const went = since ? [...P.steps].sort((a, b) => Number(b.compared.files > 0) - Number(a.compared.files > 0)) : []
  const list = all || went.length < LONG ? went : went.slice(0, 6)

  // ── What the files state ──────────────────────────────────────────────────────────────────────────────────────────
  const plans = D.plans.flatMap((id, i): Bit[] => [
    ...(i > 0 ? x(i === D.plans.length - 1 ? " and " : ", ") : []),
    { k: to[id]!.name, go: { mech: id } },
  ])
  const left = D.stated.filter((s) => !lead?.covered.has(s.id))
  const told: Group = {
    title: lead?.covered.size ? "Stated by the author, for no comment" : c ? "Stated by the author" : "Stated in the files",
    rows: left.map((s): Row => {
      const quote = rewrittenIn(P, D, s.id)
      return { ...row(s.id, statedAs(s, to)), ...(quote.length > 0 ? { quote } : {}) }
    }),
    text: [
      ...(!D.told
        ? [x("Nothing to compare. The mechanic files are newer than this, so the rest is read from the code.")]
        : D.stated.length === 0
          ? [x(`No mechanic’s state or description ${c ? "is edited" : "was edited"}.`)]
          : []),
      ...(plans.length > 0
        ? [[...x(`${c ? "It edits" : "Edited:"} the ${D.plans.length === 1 ? "plan" : "plans"} of `), ...plans, ...x(".")]]
        : []),
    ],
  }

  // ── What the code shows ───────────────────────────────────────────────────────────────────────────────────────────
  const loose = D.loose.reduce((n, l) => n + l.lines, 0)
  const bare = unsorted(P)
  const lines = P.blind
    ? "The config doesn’t say which files are the game’s code (`game_code`), so this can’t tell whether it changed."
    : D.files === 0
      ? "No game code changed."
      : `**${some(D.lines, "line", "lines")}** of game code changed.${bare ? " The mechanics don’t name their code here, so the wall can’t show which ones that touches." : loose === D.lines ? " None of them belong to a mechanic." : loose > 0 ? ` **${digits(loose)}** of them belong to no mechanic.` : ""}`
  const refs = (id: string) => {
    const all = since ? P.steps.filter((s) => s.compared.size[id] && s.number !== undefined).map((s) => `#${s.number}`) : []
    return all.length > 3 ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more` : all.join(", ")
  }
  const sized = (id: string, note: string): Row => ({
    ...row(id, note),
    ...(D.still.includes(id) ? { still: true } : {}),
    ...(D.size[id] ? { percent: (D.size[id].share / Math.max(1, D.lines)) * 100 } : {}),
  })
  const code = [...new Set([...Object.keys(D.size), ...Object.keys(D.flipped)])]
    .filter((id) => !D.appeared.includes(id))
    .sort((a, b) => Number(!!D.flipped[b]) - Number(!!D.flipped[a]) || (D.size[b]?.share ?? 0) - (D.size[a]?.share ?? 0))
  const cap = c ? 99 : 12
  const split = Object.values(D.size).some((s) => s.split !== "none")
  const found: Group = {
    title: "Found in the code",
    ...(D.still.length > 0
      ? {
          flag:
            D.still.length === 1
              ? "One mechanic’s code changed and its description didn’t."
              : `${D.still.length} mechanics’ code changed and their descriptions didn’t.`,
        }
      : {}),
    text: [W(lines)],
    points: facts(D).map(W),
    rows: [
      ...D.appeared.map((id) => sized(id, ["New", refs(id)].filter(Boolean).join(", "))),
      ...code
        .slice(0, cap)
        .map((id) =>
          sized(id, [D.flipped[id] && `Switched ${D.flipped[id]}`, D.size[id] && inWords(D.size[id]), refs(id)].filter(Boolean).join(", ")),
        ),
    ],
    ...(code.length > cap
      ? more(code.length - cap, "more, in colour on the wall")
      : code.length > 0
        ? {
            end: `A full bar is the whole change. From ${MUCH_}%, the share is blue on the wall.${split ? " Lines in a file that several share are split between them." : ""}`,
          }
        : {}),
  }
  const outsideMap = (kind: boolean, title: string, why: string): Group | false => {
    const here = D.loose.filter((l) => l.shared === kind)
    const file = { new: ", a new file", gone: ", the file is gone" }
    return (
      here.length > 0 && {
        title,
        text: [x(why)],
        rows: here.slice(0, 5).map((l) => ({
          name: shortPath(l.path),
          note: `${some(l.lines, "line", "lines")}${l.file ? file[l.file] : ""}`,
          percent: (l.lines / Math.max(1, D.lines)) * 100,
        })),
        ...more(here.length - 5, here.length === 6 ? "smaller file" : "smaller files"),
      }
    )
  }

  // ── What follows ──────────────────────────────────────────────────────────────────────────────────────────────────
  const may = Object.keys(D.mark).filter((id) => D.mark[id] === "may")
  const relies: Group | false = D.most
    ? { title: "Worked out: might be affected", text: [x("Most of the game relies on what changed, so it isn’t marked.")] }
    : may.length > 0 && {
        title: "Worked out: might be affected",
        text: [x("They rely on something that changed.")],
        rows: may.slice(0, 6).map((id) => row(id, `Relies on ${listed(reliesOn(D, to, id))}`)),
        ...more(may.length - 6, "more, outlined on the wall"),
      }
  const unknown: Group = {
    title: "Can’t be known from here",
    points: [
      x(`Whether the game ${c ? "gets" : "got"} better.`),
      ...D.unknowable.map((u) => W(`${u.say} ${c ? "This changes" : "They changed"} in ${some(u.files, "file", "files")}.`)),
    ],
  }

  const hit = Object.values(D.mark).filter((m) => m !== "may").length
  const of = since ? `${hit} of ${some(Object.keys(to).length, "mechanic", "mechanics")}` : some(hit, "mechanic", "mechanics")
  const reachOf = bare
    ? D.told
      ? ` ${since ? "They edit" : "Edits"} ${hit > 0 ? `the files of ${of}` : "no mechanic’s file"}.`
      : ""
    : ` ${since ? "They touch" : "Touches"} ${hit > 0 ? of : "no mechanic"}.`
  const free = share(loose, D.lines)
  const part =
    D.files === 0 || free < 10 || bare
      ? ""
      : ` ${loose === D.lines ? "None" : `${free}%`} of ${since ? "the changed" : "its"} code belongs to ${loose === D.lines ? "a mechanic, so the wall shows none of it" : "no mechanic, so the wall shows only part of it"}.`
  const page = (to: string) =>
    P.repo !== undefined && { points: [[{ k: c || step ? "Read it on GitHub" : "See every line on GitHub", href: `${P.repo}/${to}` }]] }
  // A draft is mostly words: what it says under its comments isn't said again, and code only when it has some.
  const isToldAbove = !!lead && left.length === 0 && plans.length === 0 && D.told && D.stated.length > 0
  const body = [
    !isToldAbove && told,
    !(lead && D.files === 0 && D.values.length === 0) && found,
    bare
      ? outsideMap(false, "Where the code changed", "By how much of the change is in each file.")
      : outsideMap(
          false,
          P.code ? "Code that belongs to nobody" : "Code that belongs to no mechanic",
          `The wall can’t show it. Name it in its mechanic’s file${P.code ? ", or among the shared code if it serves many" : ""}.`,
        ),
    outsideMap(true, "Shared code", "It serves many mechanics, so the wall can’t show which ones notice."),
    relies,
    unknown,
  ]

  const planRows = Object.keys(D.planDiffs ?? {}).flatMap((path): Row[] => {
    const diff = ownPlanDiff(P, D, path)
    if (!diff) return []
    return [
      {
        name: diff.after?.title ?? diff.before?.title ?? planName(path),
        note: !diff.before ? "Plan added" : !diff.after ? "Plan removed" : "Plan edited — click to read diff",
        go: { plan: path },
      },
    ]
  })

  if (c) {
    return {
      title: lead?.title ?? c.title,
      meta: `#${c.number}${c.draft ? ", a draft" : ""}, opened ${dayAndYear(c.opened)}.${lead ? ` ${lead.meta}` : reachOf}${part}`,
      groups: groups(
        !lead && says,
        !!live?.mcpUrl && { acts: [{ words: "Review PR with agent", deed: { do: "startTask", intent: "review", pull: c.number } }] },
        c.breaks.length > 0 && { title: "The check would fail", look: "bad", text: c.breaks.map(W) },
        ...(lead?.groups ?? []),
        !!lead && !!c.says && says,
        planRows.length > 0 && { title: "Plans changed", rows: planRows },
        ...body,
        ...beside(P, c, files),
        page(`pull/${c.number}`),
      ),
    }
  }
  if (pair && "local" in pair && P.local) {
    const localBreaks = P.local.problems.map((x) => `\`${x.file}\`: ${x.say}`)
    return {
      title: `Local working tree (${P.local.branch})`,
      meta: `${P.local.dirty ? "Uncommitted changes present. " : ""}${some(P.local.changedFiles, "file differs", "files differ")} from ${P.main.name}.${reachOf}${part}`,
      groups: groups(
        localBreaks.length > 0 && { title: "Check problems on disk", look: "bad", text: localBreaks.map(W) },
        planRows.length > 0 && { title: "Plans changed locally", rows: planRows },
        ...body,
      ),
    }
  }
  if (step) {
    return {
      title: step.title,
      meta: `${step.number !== undefined ? `#${step.number} went in on ` : "Went in on "}${dayAndYear(step.at)}.${reachOf}${part}`,
      groups: groups(
        planRows.length > 0 && { title: "Plans changed", rows: planRows },
        ...body,
        page(step.number !== undefined ? `pull/${step.number}` : `commit/${step.id}`),
      ),
    }
  }
  return {
    title: spanOf(P, pair!),
    meta: `${some(P.since!.count, "change", "changes")} went in.${reachOf}${part}`,
    groups: groups(
      {
        title: "What went in",
        rows: list.map((s) => stepRow(P, s)),
        ...(list.length < went.length
          ? { more: { words: `Show all ${went.length}`, go: { all: true } as Go } }
          : more(P.since!.count - P.steps.length, "earlier")),
      },
      planRows.length > 0 && { title: "Plans changed", rows: planRows },
      ...body,
      page(`compare/${P.since!.id}...${P.main.commit}`),
    ),
  }
}

/** Inline plan reader with word-by-word diff (including code blocks, tables, numbered/nested lists, and checkboxes). */
function planPanel(s: Shown, path: string): Panel {
  const { P, g, pair, after, clean } = s
  const D = comparedOf(P, pair)
  const diff = ownPlanDiff(P, D, path)
  const doc: PlanDoc | undefined = diff ? (after ? diff.after : diff.before) : ownPlan(P, path)
  const W = (t: string) => bits(P, t, [], g.M)
  if (!doc && !diff) {
    return {
      title: planName(path),
      meta: path,
      groups: [{ text: [x("This plan is not bundled on the page.")], points: [[{ k: "Open file", href: outside(P, path) }]] }],
    }
  }
  const owners = g.ids.filter((id) => !g.M[id]!.gone && g.M[id]!.plans.includes(path))
  const toItem = (b: PlanBlock, is?: "del" | "ins"): PlanItem => {
    if (b.k === "p") return { k: "p", bits: is ? asBits(P, [{ [is]: b.text } as Piece], g.M) : W(b.text), ...(is ? { is } : {}) }
    if (b.k === "li")
      return {
        k: "li",
        bits: is ? asBits(P, [{ [is]: b.text } as Piece], g.M) : W(b.text),
        depth: b.depth,
        ...(b.num !== undefined ? { num: b.num } : {}),
        ...(b.checked !== undefined ? { checked: b.checked } : {}),
        ...(is ? { is } : {}),
      }
    return {
      k: "pre",
      pieces: [is ? ({ [is]: b.text } as Piece) : { x: b.text }],
      ...(b.lang !== undefined ? { lang: b.lang } : {}),
      ...(b.table ? { table: true } : {}),
      ...(is ? { is } : {}),
    }
  }
  const diffBlocks = (a: PlanBlock[], b: PlanBlock[]): { items: PlanItem[]; edited: boolean } => {
    const keyOf = (blk: PlanBlock) => `${blk.k}\u0000${blk.text}`
    const markOf = (blk: Extract<PlanBlock, { k: "li" }>) => (blk.checked !== undefined ? (blk.checked ? "☑" : "☐") : blk.num ?? "•")
    let ai = 0
    let bi = 0
    let edited = false
    const items: PlanItem[] = []
    for (const [oldK, nowK] of paired(a.map(keyOf), b.map(keyOf))) {
      const oldB = oldK !== null ? a[ai++]! : undefined
      const nowB = nowK !== null ? b[bi++]! : undefined
      if (oldB && nowB && oldB.k === nowB.k) {
        if (oldB.k === "pre" && nowB.k === "pre") {
          const pieces = reworded(oldB.text, nowB.text)
          if (oldB.text !== nowB.text) edited = true
          items.push({
            k: "pre",
            pieces,
            ...(nowB.lang !== undefined ? { lang: nowB.lang } : {}),
            ...(nowB.table ? { table: true } : {}),
          })
        } else if (oldB.k === "li" && nowB.k === "li") {
          const pieces = reworded(oldB.text, nowB.text)
          const metaChanged = oldB.text !== nowB.text || oldB.checked !== nowB.checked || oldB.num !== nowB.num || oldB.depth !== nowB.depth
          if (metaChanged) edited = true
          items.push({
            k: "li",
            bits: asBits(P, pieces, g.M),
            depth: nowB.depth,
            ...(nowB.num !== undefined ? { num: nowB.num } : {}),
            ...(nowB.checked !== undefined ? { checked: nowB.checked } : {}),
            ...(oldB.checked !== nowB.checked ? { wasMark: markOf(oldB) } : {}),
          })
        } else {
          const pieces = reworded(oldB.text, nowB.text)
          if (oldB.text !== nowB.text) edited = true
          items.push({ k: "p", bits: asBits(P, pieces, g.M) })
        }
      } else {
        edited = true
        if (oldB) items.push(toItem(oldB, "del"))
        if (nowB) items.push(toItem(nowB, "ins"))
      }
    }
    return { items, edited }
  }
  const hasEditDiff = !!(diff?.before && diff?.after && after)
  const showDiff = hasEditDiff && !clean
  const diffGroups = (): Group[] => {
    const a = diff!.before!
    const b = diff!.after!
    const out: Group[] = []
    const intro = diffBlocks(a.blocks, b.blocks)
    if (intro.items.length > 0) out.push({ blocks: intro.items, ...(intro.edited ? { look: "edited" as const } : {}) })
    let ai = 0
    let bi = 0
    for (const [oldT, nowT] of paired(
      a.sections.map((sec) => sec.title),
      b.sections.map((sec) => sec.title),
    )) {
      const oldSec = oldT !== null ? a.sections[ai++]! : undefined
      const nowSec = nowT !== null ? b.sections[bi++]! : undefined
      if (oldSec && nowSec) {
        const d = diffBlocks(oldSec.blocks, nowSec.blocks)
        out.push({ title: nowSec.title, blocks: d.items, ...(d.edited || oldSec.title !== nowSec.title ? { look: "edited" as const } : {}) })
      } else if (oldSec) {
        out.push({ title: oldSec.title, is: "del", look: "edited", blocks: oldSec.blocks.map((blk) => toItem(blk, "del")) })
      } else if (nowSec) {
        out.push({ title: nowSec.title, is: "ins", look: "edited", blocks: nowSec.blocks.map((blk) => toItem(blk, "ins")) })
      }
    }
    return out
  }
  const bodyGroups: Group[] = !doc
    ? [{ text: [x(after ? "This plan was removed in this change." : "This plan did not exist yet before this change.")] }]
    : showDiff
      ? diffGroups()
      : [
          ...(doc.blocks.length > 0 ? [{ blocks: doc.blocks.map((b) => toItem(b)) }] : []),
          ...doc.sections.map((sec): Group => ({ title: sec.title, blocks: sec.blocks.map((b) => toItem(b)) })),
        ]
  return {
    title: doc?.title ?? diff?.before?.title ?? planName(path),
    meta: `${path}${showDiff ? " · Showing changes word by word" : ""}`,
    groups: groups(
      hasEditDiff && {
        look: "first",
        text: [x("Edited in this comparison.")],
        more: { words: clean ? "Show what changed in the plan" : "Show only the new text", go: { clean: !clean } },
      },
      owners.length > 0 && {
        title: "Mechanics using this plan",
        rows: owners.map((id) => line(P, g, id, `${stateName(g.M[id]!)}${g.M[id]!.agreed ? `, agreed ${day(g.M[id]!.agreed!)}` : ""}`)),
      },
      ...bodyGroups,
      { points: [[{ k: "Open raw file", href: outside(P, path) }]] },
    ),
  }
}

/** The other open changes, and the game since this one began. */
function beside(P: Overview, c: Change, files: (f: string[]) => string): Group[] {
  const mine = Object.keys(c.compared.size)
  const link = (number: number, note: string): Row => ({
    name: `#${number} ${P.changes.find((o) => o.number === number)?.title ?? ""}`,
    note,
    go: { change: number },
  })
  const near = P.changes
    .filter((o) => o !== c && !c.on.includes(o.number) && !o.on.includes(c.number) && !c.against.some((a) => a.number === o.number))
    .map((o) => ({ o, n: mine.filter((id) => o.compared.size[id]).length }))
    .filter(({ n }) => n > 0)
  const rows = [
    ...c.on.map((n) => link(n, "This one builds on it")),
    ...P.changes.filter((o) => o.on.includes(c.number)).map((o) => link(o.number, "Builds on this one")),
    ...c.against.map((a) => link(a.number, `Can’t both go in without extra work: ${files(a.files)}`)),
    ...near.map(({ o, n }) => link(o.number, `Changes code of ${n === 1 ? "one" : n} of the same mechanics`)),
  ]
  const conflict =
    c.conflicts.length > 0
      ? `It already conflicts with the game as it is, in ${files(c.conflicts)}.${c.apart ? " So this page shows what its author changed, and not how the two would be together or what the check would find." : ""}`
      : ""
  return groups(
    { title: "Other open changes", rows, ...(rows.length === 0 ? { text: [x("It overlaps with none.")] } : {}) },
    (c.behind > 0 || conflict !== "") && {
      title: "The game since this began",
      ...(conflict ? { text: [x(conflict)] } : {}),
      ...(c.behind > 0 ? { end: `${some(c.behind, "change has", "changes have")} gone in.` } : {}),
    },
  )
}

function checkPanel({ P }: Shown): Panel {
  const all = Object.values(P.mechanics)
  const read = all.filter((m) => m.switches.some((s) => s.value !== undefined))
  const n = P.problems.length
  return {
    title: "What the check covers",
    meta:
      n > 0
        ? `It finds ${some(n, "thing that disagrees", "things that disagree")} with the code.`
        : "It finds nothing wrong in these files.",
    groups: [
      {
        title: "Compared with the code",
        points: [
          ...(P.owned.length > 0 ? [`Each ${listed(P.owned)} belongs to exactly one mechanic.`] : []),
          ...(read.length > 0 ? ["Where a mechanic has a switch in the code, the switch agrees with its state."] : []),
          "Every file, plan and link that is named is there.",
          "Nothing live relies on something that isn’t.",
          ...(P.roadmap.length > 0 ? ["What is planned, being built or switched off is on the roadmap."] : []),
        ].map((t) => x(t)),
      },
      {
        title: "Never checked",
        points: [
          "Whether a description or a known gap is true. They are written by hand.",
          ...(read.length < all.length
            ? [
                `The state of ${all.length - read.length} of the ${all.length} mechanics. ${read.length === 0 ? "None has" : read.length === 1 ? "Only one has" : `Only ${read.length} have`} a switch that the code can confirm${read.length > 0 ? `: ${listed(read.map((m) => m.name))}` : ""}.`,
              ]
            : []),
          ...(P.code
            ? [
                `Whether code sits with the right mechanic. Of ${digits(P.code.files)} files of game code, ${P.code.shared} ${P.code.shared === 1 ? "is" : "are"} shared by many on purpose${P.code.unowned > 0 ? ` and ${P.code.unowned} ${P.code.unowned === 1 ? "belongs" : "belong"} to nobody` : ""}. A change there touches nothing on the wall.`,
              ]
            : []),
        ].map((t) => x(t)),
      },
    ],
  }
}

function wrongPanel({ P, g }: Shown): Panel {
  return {
    title: "The files and the code disagree",
    meta: "Until this is settled, don’t trust the state shown.",
    groups: P.problems.map((p) => ({
      text: [bits(P, p.id !== undefined ? p.say : `\`${p.file}\`: ${p.say}`)],
      ...(p.id !== undefined && g.M[p.id] ? { rows: [line(P, g, p.id, p.file)] } : {}),
    })),
  }
}

export function panelOf(s: Shown, view: View): Panel {
  switch (view.k) {
    case "mech":
      return mechPanel(s, view.id)
    case "plan":
      return planPanel(s, view.path)
    case "changes":
      return changesPanel(s)
    case "results":
      return resultsPanel(s)
    case "cmp":
      return s.pair && comparedOf(s.P, s.pair) ? comparePanel(s) : nextPanel(s)
    case "check":
      return checkPanel(s)
    case "wrong":
      return wrongPanel(s)
    default:
      return nextPanel(s)
  }
}
