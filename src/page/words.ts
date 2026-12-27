/** The page's words: states, dates, counts, and the small markdown the files are written in. */
import type { Mech, Overview, Size } from "../overview/types.ts"
import type { State } from "../types.ts"

/** What a click leads to. */
export type Go =
  | { mech: string }
  | { plan: string }
  | { change: number }
  | { step: string }
  | { local: true }
  | { all: true }
  | { clean: boolean }
  | { clearLit: true }
  | { talk: true }
  | { work: true }
/** A piece of a sentence: words, or a link to something here or outside. `is`: only in the old text, or only in the new. */
export type Bit =
  | { x: string; bold?: boolean; italic?: boolean; code?: boolean; hit?: boolean; is?: "del" | "ins" }
  | { k: string; go: Go }
  | { k: string; href: string }

export type Lit = State | "gaps"
/** A state in one word, for the small label on a note. */
export const BRIEF: Record<State, string> = {
  live: "Live",
  off: "Off",
  building: "Building",
  planned: "Planned",
  idea: "Idea",
  cut: "Cut",
}
export const LITS: Record<Lit, [name: string, says: string]> = {
  live: ["Live", "Players have it."],
  off: ["Switched off", "Made, but players can’t reach it."],
  building: ["Being built", "Partly made, and players don’t have it yet."],
  planned: ["Planned", "There is a plan, or a clear list of what to build."],
  idea: ["Idea", "Worth keeping, but nothing is worked out."],
  cut: ["Cut", "Removed or decided against, and kept so the reason isn’t forgotten."],
  gaps: ["Known gaps", "Problems or missing parts in something players have."],
}
/** The headings that say something is missing (docs: "A mechanic's file"). Under any other, a live mechanic is whole. */
const MISSING = /^(known gaps|what is left|where it stands)$/i
export const missing = (m: Mech) => m.sections.filter((s) => MISSING.test(s.title.trim()))
export const hasGap = (m: Mech) => m.state === "live" && missing(m).length > 0

const MONTHS = "January February March April May June July August September October November December".split(" ")
/** A date as it is written, or a moment as the reader's own clock has it. */
const parts = (s: string): [number, number, number] => {
  if (s.length === 10) return s.split("-").map(Number) as [number, number, number]
  const d = new Date(s)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
}
export const day = (s: string) => `${parts(s)[2]} ${MONTHS[parts(s)[1] - 1]}`
export const dayAndYear = (s: string) => `${day(s)} ${parts(s)[0]}`
export const brief = (s: string) => `${parts(s)[2]} ${MONTHS[parts(s)[1] - 1]!.slice(0, 3)}`
export const clock = (s: string) => {
  const d = new Date(s)
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}

export const digits = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, "\u00a0")
export const some = (n: number, one: string, many: string) => `${digits(n)} ${n === 1 ? one : many}`
/** More of a thing whose name the config gives in the singular. */
export const plural = (one: string) =>
  /is$/.test(one)
    ? one.replace(/is$/, "es")
    : /[^aeiou]y$/.test(one)
      ? one.replace(/y$/, "ies")
      : /(s|x|z|ch|sh)$/.test(one)
        ? `${one}es`
        : `${one}s`
export const listed = (all: string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`)
export const percent = (n: number) => (n < 1 ? "under 1%" : `${n}%`)
export const share = (n: number, of: number) => Math.round((n / Math.max(1, of)) * 100)
export const capital = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1)

const MARKS = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*\s](?:[^*]*[^*\s])?)\*|`([^`]+)`/g
export const plain = (s: string) => s.replace(MARKS, (_, link, __, bold, italic, code) => link ?? bold ?? italic ?? code)
export const firstSentence = (s: string) => /^.*?[.!?](?=\s|$)/.exec(plain(s))?.[0] ?? plain(s)

/** A path short enough for a sentence. `index.ts` and its like say nothing alone, so they keep their folder. */
export const shortPath = (path: string) => {
  const all = path.split("/")
  return all.slice(/^(index|main|mod)\./.test(all[all.length - 1]!) ? -2 : -1).join("/")
}
/** "40-a-roof-over-it.md" as "Plan 40: a roof over it". */
export const planName = (path: string) => {
  const file = shortPath(path)
  const m = /^(\d+(?:-\d+)*)-(.+)\.md$/.exec(file)
  return m ? `Plan ${m[1]}: ${m[2]!.replace(/-/g, " ")}` : file
}
export const outside = (P: Overview, to: string) => (/^[a-z][a-z+.-]*:/i.test(to) ? to : P.links + to)
/** Anyone can write a description, and an address of another kind than these could do something when it is pressed. */
const isSafe = (to: string) => !/^[a-z][a-z0-9+.-]*:/i.test(to) || /^(https?|mailto):/i.test(to)

/** How much of a mechanic's code changed, and whether that code is its own. */
export const inWords = (s: Size) =>
  `${some(s.lines, "line", "lines")} in ${shortPath(s.top)}${s.files > 1 ? ` and ${s.files - 1} more` : ""}${
    s.split === "all"
      ? `, shared with ${s.files > 1 ? "others" : some(s.topOthers, "other", "others")}`
      : s.split === "some"
        ? ", partly shared"
        : ""
  }`

const LETTER = "[\\p{L}\\p{N}]"
/** Whether a word in `text` begins with `stem`. */
export const begins = (text: string, stem: string) => new RegExp(`(?<!${LETTER})${stem}`, "iu").test(text)

/**
 * The files' markdown as pieces to draw. `stems` are the words looked for, which are marked. `there`: the mechanics a link
 * can lead to, where a change adds some.
 */
export function bits(P: Overview, text: string, stems: string[] = [], there: object = P.mechanics, part = false): Bit[] {
  const out: Bit[] = []
  const put = (x: string, how: { bold?: boolean; italic?: boolean; code?: boolean } = {}) => {
    if (stems.length === 0) return void out.push({ x, ...how })
    const found = part
      ? new RegExp(`(${stems.join("|")})`, "giu")
      : new RegExp(`(${stems.map((s) => `(?<!${LETTER})${s}${LETTER}*`).join("|")})`, "giu")
    x.split(found).forEach((piece, i) => piece !== "" && out.push({ x: piece, ...how, ...(i % 2 ? { hit: true } : {}) }))
  }
  let at = 0
  for (const m of text.matchAll(MARKS)) {
    if (m.index > at) put(text.slice(at, m.index))
    if (m[3] !== undefined) put(m[3], { bold: true })
    else if (m[4] !== undefined) put(m[4], { italic: true })
    else if (m[5] !== undefined) put(m[5], { code: true })
    else if (m[2]!.startsWith("#"))
      out.push(Object.hasOwn(there, m[2]!.slice(1)) ? { k: m[1]!, go: { mech: m[2]!.slice(1) } } : { x: m[1]! })
    else if (!isSafe(m[2]!)) put(m[1]!)
    else {
      const target = m[2]!.split("#")[0]!
      if (P.plans && Object.hasOwn(P.plans, target)) out.push({ k: m[1]!, go: { plan: target } })
      else out.push({ k: m[1]!, href: outside(P, m[2]!) })
    }
    at = m.index + m[0].length
  }
  if (at < text.length) put(text.slice(at))
  return out
}
