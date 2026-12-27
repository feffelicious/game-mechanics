/**
 * What a pull request answers of the owner's comments, from the section with that heading in its description. The page's
 * task teaches the format (page/talk.ts), and agents get formats slightly wrong, so this reads it forgivingly: what it can't
 * place stays as plain text. Anyone may have written the description, so nothing in it may cost much time or be trusted.
 */
import type { Answer, Answers } from "./types.ts"

/** How much of a description is read: a text, the comments answered, the paragraphs of one, and a question's answers. */
const LONGEST = 4000
const MOST = 60
const PARTS_KEPT = 30
const CHOICES = 6

const SECTION = /^(?:the )?(?:answers?|repl(?:y|ies)|responses?) to (?:(?:the|my|your|all|owner['’]s|the owner['’]s) )?comments?$/i
const IDEA = /\bnew idea\b/i
const DRAFT = /^the (?:whole )?draft(?: as a whole)?$/i
const LABEL = /^(?:[-*+]\s+)?[*_]*(changed|changes|question)(?: (?:notes?|mechanics?|files?))?[*_]*\s?:[*_]*(.*)$/i
const AGREED = /^(?:[-*+]\s+)?[*_]*agreed(?: by [\p{L} ]{1,40}?)?(?: on)?[*_]*\s?:?[*_]*\s*(\d{4}-\d{2}-\d{2})[*_]*\.?$/iu
const NOTHING = /^\W*(?:nothing|none|no|n\/a)\b/i
const ITEM = /^(?:[-*+]|\d{1,3}[.)])\s+(\S.*)$/
const TAG_ALONE = /^<\/?[a-z][^<>]*>$/i
const LINKED = /\[([^\][]+)\]\(([^)\s(]+)\)/g
const SIGNED = /\[[^\][]+\]\(([^)\s(]+)\)|`([^`]+)`/g

type Names = Record<string, { name: string }>
type Line = { text: string; quote?: string; plain?: true }

const cut = (s: string) => (s.length > LONGEST ? `${s.slice(0, LONGEST)}…` : s)
/** Without the marks and the number around it: "**1. Jump:**" to "Jump". */
const bare = (s: string) => {
  let t = s.trim()
  for (let was = ""; was !== t;) {
    was = t
    t = t
      .replace(/^[*_]+|[*_:]+$/g, "")
      .replace(/^(?:comment )?\d{1,3}[.):]\s+/i, "")
      .trim()
  }
  return t
}

/** The lines, without comments, and knowing which are quoted and which stand in a block of code. */
function linesOf(body: string): Line[] {
  const out: Line[] = []
  const raw = body.split(/\r\n|\r|\n/).map(cut)
  const lastEnd = raw.reduce((last, l, i) => (l.includes("-->") ? i : last), -1)
  let fence = ""
  let isHidden = false
  for (const [i, whole] of raw.entries()) {
    let text = whole.trim()
    if (isHidden) {
      const end = text.indexOf("-->")
      if (end < 0) continue
      isHidden = false
      text = text.slice(end + 3).trim()
    }
    const mark = /^(?:`{3,}|~{3,})/.exec(text)?.[0]
    if (fence !== "") {
      if (mark !== undefined && mark.startsWith(fence) && text === mark) fence = ""
      else out.push({ text, plain: true })
      continue
    }
    if (mark !== undefined) {
      fence = mark
      continue
    }
    if (text.startsWith(">")) {
      out.push({ text, quote: text.slice(1).replace(/^ /, "") })
      continue
    }
    for (let from = text.indexOf("<!--"); from >= 0; from = text.indexOf("<!--", from)) {
      const end = text.indexOf("-->", from)
      if (end < 0) {
        // One that never ends hides nothing here, or a stray sign would take every answer after it along.
        if (i < lastEnd) {
          isHidden = true
          text = text.slice(0, from).trim()
        }
        break
      }
      text = `${text.slice(0, from)}${text.slice(end + 3)}`.trim()
    }
    out.push({ text })
  }
  return out
}

/** A line that could be a title. Those without `#` have no level, and count only before a quote. */
function titleOf({ text, quote, plain }: Line): { words: string; level?: number } | undefined {
  if (quote !== undefined || plain) return undefined
  const heading = /^(#{1,6})(?:\s+|(?=[\p{L}*[`]))(.*)$/u.exec(text)
  if (heading) return { words: bare(heading[2]!.trimEnd().replace(/#+$/, "")), level: heading[1]!.length }
  const isBold = /^(?:\*\*|__)/.test(text) && /(?:\*\*|__):?$/.test(text) && text.length > 4
  return isBold || /^\d{1,3}[.)]\s+\S/.test(text) ? { words: bare(text) } : undefined
}

/** @param names the mechanics of both sides of the change, by id */
export function answersOf(body: string, names: Names, folder: string): Answers | undefined {
  const ids = Object.keys(names)
  const byName = new Map(ids.map((id) => [names[id]!.name.toLowerCase(), id]))
  const known = new Set(ids)
  /** The mechanic that a name, an id or a path means. */
  const idOf = (said: string): string | undefined => {
    const s = said.trim().replace(/^[`"“'*_]+|[`"”'*_.,:;]+$/g, "")
    const path = s.replace(/[#?].*$/, "").replace(/\.md$/i, "")
    const last = path.slice(path.lastIndexOf("/") + 1)
    const isPath = !path.includes("/") || `/${path}`.endsWith(`/${folder}/${last}`)
    return isPath && known.has(last) ? last : isPath && known.has(last.toLowerCase()) ? last.toLowerCase() : byName.get(s.toLowerCase())
  }
  /** What stands in a text as a link, as code, or in brackets. */
  const marked = (s: string) => [
    ...[...s.matchAll(LINKED)].flatMap((l) => [l[2]!, l[1]!]),
    ...[...s.matchAll(/`([^`]+)`/g)].map((l) => l[1]!),
    ...[...s.matchAll(/\(([^()]+)\)/g)].map((l) => l[1]!),
  ]
  const first = (all: string[]) => all.map(idOf).find((id) => id !== undefined)
  const noteOf = (title: string) => first([title, ...marked(title), title.replace(/\s*\([^()]*\)\s*$/, ""), title.split(/:| [–—-] /)[0]!])
  /** Links to a mechanic's file lead to its note. */
  const led = (s: string) =>
    s.replace(LINKED, (whole, words: string, to: string) => {
      const id = to.includes(".md") ? idOf(to) : undefined
      return id === undefined ? whole : `[${words}](#${id})`
    })
  /** The mechanics in a "Changed:" line, and whether all of it was understood. */
  const changedIn_ = (value: string): { ids: string[]; all: boolean } => {
    const whole = idOf(value)
    if (whole !== undefined) return { ids: [whole], all: true }
    if (value.trim() === "") return { ids: [], all: true }
    // Whatever is named after "nothing" is the reason, and that is worth reading.
    if (NOTHING.test(value) && idOf(value.split(/[,;]/)[0]!) === undefined)
      return { ids: [], all: !/[\p{L}\p{N}]/u.test(value.replace(NOTHING, "")) }
    const signs = [...value.matchAll(SIGNED)].map((l) => (l[1] ?? l[2])!)
    const others = (signs.length > 0 ? value.replace(SIGNED, ",") : value)
      .split(/[,;]/)
      .flatMap((p) => (idOf(p) !== undefined ? [p] : p.split(/\band\b|&/i)))
    // Beside names that are marked as such, other words only explain.
    const parts = [...signs, ...(signs.length > 0 ? others.filter((p) => idOf(p) !== undefined) : others)]
    const named = parts.filter((p) => p.trim() !== "").map(idOf)
    const found = named.filter((id) => id !== undefined)
    return { ids: found, all: found.length === named.length }
  }

  const lines = linesOf(body)
  const isQuotedNext = (i: number) => {
    let k = i + 1
    while (k < lines.length && lines[k]!.text === "") k++
    return lines[k]?.quote !== undefined
  }

  const out: Answers = { text: [], comments: [] }
  let isFound = false
  /** The level of the section's heading, while in it. */
  let inside = 0
  let here: Answer | undefined
  /** The level of its title: another heading on it is no part of the answer. */
  let level: number | undefined
  let quoted: string[] | undefined
  /** What a line that only goes on belongs to, and which list the items are for. */
  let open: string[] | undefined
  let list: "points" | "changed" | "options" = "points"
  /** Whether the list under "Changed:" has begun, and whether an empty line came after that. */
  let hasChanged = false
  let isApart = false
  const start = (words: string) => {
    const note = noteOf(words)
    const title =
      note !== undefined ? names[note]!.name : IDEA.test(words) || words === "" ? "" : cut(words.replace(LINKED, "$1").replace(/[`*]/g, ""))
    here = { ...(note !== undefined ? { note } : {}), title, said: "", text: [], points: [], changed: [] }
    out.comments.push(here)
    quoted = []
    open = undefined
    list = "points"
  }
  const put = (to: string[], words: string) => {
    if (to.length < PARTS_KEPT) to.push(led(cut(words)))
    open = to
  }
  const goOn = (words: string) => {
    if (open && open.length > 0) open[open.length - 1] = cut(`${open[open.length - 1]!} ${led(words)}`)
  }

  for (const [i, line] of lines.entries()) {
    const title = titleOf(line)
    if (title && SECTION.test(title.words) && (title.level !== undefined || inside === 0)) {
      isFound = true
      inside = title.level ?? 6
      here = undefined
      open = undefined
      continue
    }
    if (inside === 0) continue
    if (title) {
      const isKnown = noteOf(title.words) !== undefined || IDEA.test(title.words) || DRAFT.test(title.words)
      const isOut = title.level !== undefined && title.level <= inside
      if ((isQuotedNext(i) && (!isOut || isKnown)) || (title.level !== undefined && !isOut && isKnown)) {
        if (out.comments.length >= MOST) break
        start(title.words)
        level = title.level
        continue
      }
      if (isOut) {
        inside = 0
        here = undefined
        continue
      }
      if (title.level !== undefined) {
        // A heading of another kind. Below an answer's own it is a line of it.
        if (level !== undefined && title.level <= level) here = undefined
        put(here ? here.text : out.text, title.words)
        quoted = undefined
        open = undefined
        continue
      }
    }
    if (line.quote !== undefined) {
      if (!here && out.comments.length === 0) start("")
      if (quoted) quoted.push(line.quote)
      else put(here ? here.text : out.text, line.quote)
      if (here && quoted) here.said = cut(quoted.join("\n").trim())
      continue
    }
    const { text } = line
    if (text === "") {
      if (quoted && quoted.length > 0) quoted.push("")
      open = undefined
      if (list === "options" && here?.ask?.options.length) list = "points"
      if (list === "changed" && hasChanged) isApart = true
      continue
    }
    if (TAG_ALONE.test(text)) continue
    const agreed = AGREED.exec(text)
    if (agreed && !Number.isNaN(Date.parse(agreed[1]!))) {
      out.agreed = agreed[1]!
      continue
    }
    if (!here) {
      const item = ITEM.exec(text)
      if (open && !item) goOn(text)
      else put(out.text, item ? item[1]! : text)
      continue
    }
    if (quoted) {
      quoted = undefined
      // Without the sign for a quote, the words can still stand in quotation marks.
      const inMarks = /^[“"](.+)[”"]$/.exec(text)
      if (here.said === "" && inMarks) {
        here.said = inMarks[1]!
        continue
      }
    }
    const label = line.plain ? null : LABEL.exec(text)
    if (label) {
      const value = label[2]!.trim()
      open = undefined
      if (/^q/i.test(label[1]!)) {
        if (here.ask) put(here.text, value)
        else {
          here.ask = { words: cut(value), options: [] }
          list = "options"
        }
      } else {
        const { ids: found, all } = changedIn_(value)
        here.changed = [...new Set([...here.changed, ...found])]
        if (!all) put(here.text, text)
        list = value === "" ? "changed" : "points"
        hasChanged = isApart = false
        open = undefined
      }
      continue
    }
    const item = line.plain ? null : ITEM.exec(text)
    if (item) {
      if (list === "options" && here.ask) {
        if (here.ask.options.length < CHOICES) here.ask.options.push(cut(bare(item[1]!)))
        continue
      }
      // After an empty line another list may have begun: then only a name alone is still one of these.
      if (list === "changed" && isApart && idOf(item[1]!) === undefined) list = "points"
      if (list === "changed") {
        hasChanged = true
        const { ids: found, all } = changedIn_(item[1]!.split(/: | [–—-] /)[0]!)
        here.changed = [...new Set([...here.changed, ...found])]
        if (all) continue
      }
      put(here.points, item[1]!)
      continue
    }
    // "Possible answers:" before the list says nothing of its own.
    if (list === "options" && here.ask?.options.length === 0 && /:$/.test(text)) continue
    if (list === "options" && here.ask && here.ask.options.length === 0 && (here.ask.words === "" || !/[?]$/.test(here.ask.words))) {
      here.ask.words = cut(`${here.ask.words} ${text}`.trim())
      continue
    }
    list = "points"
    if (open) goOn(text)
    else put(here.text, text)
  }
  for (const a of out.comments) if (a.ask && (a.ask.words === "" || (NOTHING.test(a.ask.words) && !a.ask.words.includes("?")))) delete a.ask
  out.comments = out.comments.filter((a) => a.said !== "" || a.ask || a.text.length + a.points.length + a.changed.length > 0)
  return isFound && (out.comments.length > 0 || out.text.length > 0 || out.agreed !== undefined) ? out : undefined
}
