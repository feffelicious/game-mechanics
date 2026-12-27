/** Turning files written for people into the pieces the page shows. No git and no disk: text in, data out. */
import { resolveLink } from "../check.ts"
import type { Found, Mechanic } from "../types.ts"
import type { Mech, PlanBlock, PlanDoc, PlanSection, RoadmapRow, Section, Switch } from "./types.ts"

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g
/** What a paragraph of links to the design begins with. */
const DESIGN = /^Design:\s*/
/** The heading every pull request begins with (docs: "In every change"), or an older one about the players. */
const PLAYERS = /\bplayers?\b/i
const PLAYERS_FIRST = /^what changes for players$/i

/** Lead every link in a file of `fromFolder` to its target: `#id` for a mechanic in `mechFolder`, else a path from the root. */
export function leadLinks(text: string, fromFolder: string, ids: ReadonlySet<string>, mechFolder = fromFolder): string {
  return text.replace(LINK, (whole, words: string, to: string) => {
    if (/^[a-z][a-z+.-]*:/i.test(to) || to.startsWith("#")) return whole
    const path = resolveLink(fromFolder, to)
    const id = path.startsWith(`${mechFolder}/`) && path.endsWith(".md") ? path.slice(mechFolder.length + 1, -3) : ""
    const anchor = to.includes("#") ? to.slice(to.indexOf("#")) : ""
    return ids.has(id) ? `[${words}](#${id})` : `[${words}](${path}${anchor})`
  })
}

/** Markdown as headings with paragraphs and list items under them. What stands before the first heading has no title. */
export function sectionsOf(markdown: string): (Section & { level: number })[] {
  const out: (Section & { level: number })[] = [{ level: 0, title: "", text: [], points: [] }]
  let open: { list: string[] } | undefined
  let fenced = false
  for (const line of markdown.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    const here = out[out.length - 1]!
    if (/^\s*```/.test(line)) fenced = !fenced
    const heading = fenced ? null : /^(#{1,6})\s+(.+?)\s*#*$/.exec(line)
    const item = fenced ? null : /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line)
    if (heading) {
      out.push({ level: heading[1]!.length, title: heading[2]!, text: [], points: [] })
      open = undefined
    } else if (line.trim() === "" || fenced || /^\s*(```|\|)/.test(line)) {
      open = undefined
    } else if (item) {
      here.points.push(item[1]!.trim())
      open = { list: here.points }
    } else if (open) {
      open.list[open.list.length - 1] += ` ${line.trim()}`
    } else {
      here.text.push(line.trim())
      open = { list: here.text }
    }
  }
  return out
}

const isTableRow = (line: string) => /^\s*\|/.test(line)
const isTableSep = (line: string) => /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line)

/**
 * A plan file as the page shows it: title, intro, and sections with paragraphs, ordered/nested/checkbox list items,
 * markdown tables, and fenced code blocks preserved verbatim so no numbers or code vanish from reading or diffing.
 */
export function planOf(path: string, markdown: string, mechFolder: string, ids: ReadonlySet<string>): PlanDoc {
  const fromFolder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ""
  const lead = (s: string) => leadLinks(s, fromFolder, ids, mechFolder)
  const rawLines = markdown.split(/\r?\n/)
  const out: (PlanSection & { level: number })[] = [{ level: 0, title: "", blocks: [] }]
  let open: PlanBlock | undefined
  let inComment = false

  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i]!
    const here = out[out.length - 1]!

    // Strip HTML comments outside fenced blocks.
    if (inComment) {
      const end = line.indexOf("-->")
      if (end < 0) continue
      line = line.slice(end + 3)
      inComment = false
      if (line.trim() === "") {
        open = undefined
        continue
      }
    }
    const fenceOpen = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)
    if (fenceOpen) {
      open = undefined
      const marker = fenceOpen[1]!
      const lang = fenceOpen[2]!.trim()
      const closeRe = new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`)
      const body: string[] = []
      while (++i < rawLines.length && !closeRe.test(rawLines[i]!)) body.push(rawLines[i]!)
      here.blocks.push({ k: "pre", text: body.join("\n"), ...(lang ? { lang } : {}) })
      continue
    }

    // Inline or multi-line HTML comments outside code blocks.
    line = line.replace(/<!--[\s\S]*?-->/g, "")
    const commentStart = line.indexOf("<!--")
    if (commentStart >= 0) {
      line = line.slice(0, commentStart)
      inComment = true
      if (line.trim() === "") {
        open = undefined
        continue
      }
    }

    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line)
    if (heading) {
      out.push({ level: heading[1]!.length, title: lead(heading[2]!), blocks: [] })
      open = undefined
      continue
    }

    if (line.trim() === "") {
      open = undefined
      continue
    }

    // Markdown table: either leading `|` rows or header row containing `|` followed by a separator row.
    if (isTableRow(line) || (line.includes("|") && i + 1 < rawLines.length && isTableSep(rawLines[i + 1]!))) {
      open = undefined
      const rows: string[] = [line.trimEnd()]
      while (i + 1 < rawLines.length) {
        const next = rawLines[i + 1]!
        if (next.trim() === "" || (!isTableRow(next) && !next.includes("|"))) break
        rows.push(next.trimEnd())
        i++
      }
      here.blocks.push({ k: "pre", table: true, text: rows.join("\n") })
      continue
    }

    const item = /^(\s*)(?:([-*+])|(\d+[.)]))\s+(.+)$/.exec(line)
    if (item) {
      const indent = item[1]!.replace(/\t/g, "  ").length
      const depth = Math.min(4, Math.floor(indent / 2))
      const num = item[3]
      let body = item[4]!.trim()
      let checked: boolean | undefined
      const box = /^\[([ xX])\]\s+(.*)$/.exec(body)
      if (box) {
        checked = box[1] !== " "
        body = box[2]!.trim()
      }
      const block: PlanBlock = {
        k: "li",
        text: lead(body),
        depth,
        ...(num !== undefined ? { num } : {}),
        ...(checked !== undefined ? { checked } : {}),
      }
      here.blocks.push(block)
      open = block
      continue
    }

    if (open && (open.k === "p" || open.k === "li")) {
      open.text += ` ${lead(line.trim())}`
    } else {
      const block: PlanBlock = { k: "p", text: lead(line.trim()) }
      here.blocks.push(block)
      open = block
    }
  }

  const [intro, first, ...after] = out
  const isTopTitle = first !== undefined && first.level === 1 && intro!.blocks.length === 0
  const file = path.slice(path.lastIndexOf("/") + 1)
  const title = isTopTitle ? first.title : file.replace(/\.md$/i, "")
  const blocks = isTopTitle ? first.blocks : intro!.blocks
  const rest = isTopTitle ? after : first ? [first, ...after] : []
  return {
    path,
    title,
    blocks,
    sections: rest.map(({ title: t, blocks: b }) => ({ title: t, blocks: b })),
  }
}

/** A mechanic as the page shows it. `found` is what the config's patterns found in the code. */
export function mechOf(
  m: Mechanic,
  folder: string,
  ids: ReadonlySet<string>,
  plansFolder: string,
  found: Record<string, Found[]>,
  switchGroups: string[],
): Mech {
  const [intro, ...rest] = sectionsOf(leadLinks(m.body, folder, ids))
  const design = intro!.text
    .filter((t) => DESIGN.test(t))
    .flatMap((t) => [...t.matchAll(LINK)].map((l): [string, string] => [l[1]!, l[2]!]))
  const switches = switchGroups.flatMap((group) =>
    (m.owns[group] ?? []).map((name): Switch => {
      const value = found[group]?.find((f) => f.name === name)?.value
      return value === undefined ? { name } : { name, value }
    }),
  )
  return {
    name: m.name,
    area: m.area,
    state: m.state,
    ...(m.agreed !== undefined ? { agreed: m.agreed } : {}),
    needs: m.depends_on,
    text: intro!.text.filter((t) => !DESIGN.test(t)),
    points: intro!.points,
    design,
    sections: rest.map(({ title, text, points }) => ({ title, text, points })),
    plans: m.plans.map((p) => `${plansFolder}/${p}`),
    code: m.code,
    switches,
  }
}

const capital = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1)
/** A piece of an entry as a sentence of its own: "Ideas without a plan:" to "Ideas without a plan.". */
const sentence = (s: string) => {
  const bare = s
    .replace(LINK, "$1")
    .replace(/\*\*/g, "")
    .replace(/^[\s,:;.]+|[\s,:;]+$/g, "")
  return bare === "" ? "" : capital(bare) + (/[.!?]$/.test(bare) ? "" : ".")
}

/**
 * The roadmap's numbered entries, a row for each mechanic an entry links to, and the lists after them. An entry that links
 * to none keeps its bold words as a title.
 */
export function roadmapOf(markdown: string, folder: string, ids: ReadonlySet<string>): { rows: RoadmapRow[]; todo: Section[] } {
  const text = leadLinks(markdown, folder, ids)
  const rows: RoadmapRow[] = []
  const todo: Section[] = []
  // Entries are told from other lists by their numbers, so this reads the lines and not `sectionsOf`.
  let entry: { number: number; part: number; words: string } | undefined
  let lastNum: number | undefined
  let part = 0
  let sawBreak = false
  let fenced = false
  const close = () => {
    if (!entry) return
    const { number, part: listPart, words } = entry
    entry = undefined
    const partField = listPart > 0 ? { list: listPart } : {}
    const links = [...words.matchAll(LINK)].filter((l) => l[2]!.startsWith("#") && ids.has(l[2]!.slice(1)))
    if (links.length === 0) {
      const bold = /^\*\*(.+?)\*\*\s*(.*)$/.exec(words)
      rows.push({
        number,
        ...partField,
        title: (bold ? bold[1]! : words).replace(LINK, "$1").replace(/\.$/, ""),
        note: bold ? sentence(bold[2]!) : "",
      })
      return
    }
    // The first row says what the entry says beside its first name; later names stand there too, so they need no note.
    const before = sentence(words.slice(0, links[0]!.index))
    const after = sentence(words.slice(links[0]!.index + links[0]![0].length))
    links.forEach((l, i) => rows.push({ number, ...partField, id: l[2]!.slice(1), note: i > 0 ? "" : before !== "" ? before : after }))
  }
  let list: Section | undefined
  let lead = ""
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      close()
      list = undefined
      fenced = !fenced
      if (lastNum !== undefined) sawBreak = true
      continue
    }
    if (fenced) continue
    const numbered = /^(\d+)[.)]\s+(.+)$/.exec(line)
    const item = /^[-*+]\s+(.+)$/.exec(line)
    if (numbered) {
      close()
      list = undefined
      const parsed = Number(numbered[1])
      if (lastNum !== undefined && sawBreak && parsed === 1) {
        part++
        lastNum = undefined
      }
      sawBreak = false
      const number = lastNum === undefined ? parsed : Math.max(lastNum + 1, parsed)
      lastNum = number
      entry = { number, part, words: numbered[2]!.trim() }
    } else if (item) {
      close()
      if (lastNum !== undefined) sawBreak = true
      if (!list) todo.push((list = { title: sentence(lead).replace(/\.$/, ""), text: [], points: [] }))
      list.points.push(item[1]!.trim())
    } else if (line.trim() === "") {
      close()
      if (list) lead = ""
      list = undefined
    } else if (entry) entry.words += ` ${line.trim()}`
    else if (list) list.points[list.points.length - 1] += ` ${line.trim()}`
    else {
      if (lastNum !== undefined && !/^(?: {2,}|\t)/.test(line)) sawBreak = true
      lead = /^#/.test(line) ? "" : `${lead} ${line.trim()}`.trim()
    }
    if (line.trim() === "" && !list && /[.!?]$/.test(lead)) lead = ""
  }
  close()
  return { rows, todo }
}

/** What a change says about the players, from the section with that heading, or undefined when it has none. */
export function saysOf(body: string): Section | undefined {
  const all = sectionsOf(body)
  const at = all.findIndex((s) => PLAYERS_FIRST.test(s.title.trim()))
  const from = at >= 0 ? at : all.findIndex((s) => s.level > 0 && PLAYERS.test(s.title))
  if (from < 0) return undefined
  const head = all[from]!
  const text = [...head.text]
  const points = [...head.points]
  // The headings under it belong to it.
  for (const s of all.slice(from + 1)) {
    if (s.level <= head.level) break
    text.push(...s.text)
    points.push(...s.points)
  }
  if (text.length + points.length === 0) return undefined
  return { title: head.title, text, points }
}

/** Whether players will notice, by the change's own words. Its heading can say when, such as "once it is on". */
export function noticeOf(says: Section | undefined, gameCode: boolean): "now" | "later" | "unsaid" | "none" {
  if (!gameCode) return "none"
  if (!says) return "unsaid"
  const nothing = /^\W*(nothing|none|no change)\b/i.test(says.text[0] ?? says.points[0] ?? "")
  return nothing || /\b(once|when|after)\b/i.test(says.title) ? "later" : "now"
}
