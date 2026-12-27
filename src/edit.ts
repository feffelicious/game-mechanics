/**
 * Safe, minimal owner edits to tracked mechanics files: reordering the roadmap, setting or clearing a mechanic's `agreed`
 * date, and adding a new `idea` stub. Pure text transforms are exported for unit tests; disk writers validate inputs and
 * refuse to break existing files or write outside the project.
 */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { onDisk } from "./files.ts"
import { CONFIG, loadAndCheck } from "./load.ts"
import { parseMechanic } from "./parse.ts"
import type { Config } from "./types.ts"

const ID_RE = /^[a-z0-9][a-z0-9-]*$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Detect whether a file uses CRLF so we keep its line endings intact on Windows. */
const eolOf = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n")

/** Stable content hash (LF-normalized) for detecting stale roadmap reorder requests. */
export const roadmapHashOf = (text: string): string =>
  createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest("hex")

/** Turn an arbitrary idea name into a clean kebab-case file id. */
export function slugOf(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
}

/**
 * Set or clear `agreed: YYYY-MM-DD` in a mechanic file's frontmatter, keeping the rest of the file verbatim.
 * Throws if the file has no valid header or the date is malformed.
 */
export function setAgreedInText(text: string, date: string | null): string {
  if (date !== null && !DATE_RE.test(date)) throw new Error(`agreed must be YYYY-MM-DD, got "${date}".`)
  const eol = eolOf(text)
  const m = /^---(\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))([\s\S]*)$/.exec(text)
  if (!m) throw new Error("Mechanic file has no --- header.")
  const lines = m[2]!.split(/\r?\n/)
  const out: string[] = []
  let replaced = false
  for (const line of lines) {
    if (/^agreed:\s*/.test(line)) {
      if (date !== null) {
        out.push(`agreed: ${date}`)
        replaced = true
      }
      continue
    }
    out.push(line)
  }
  if (date !== null && !replaced) {
    const stateIdx = out.findIndex((l) => /^state:\s*/.test(l))
    const at = stateIdx >= 0 ? stateIdx + 1 : out.length
    out.splice(at, 0, `agreed: ${date}`)
  }
  return `---${m[1]}${out.join(eol)}${m[3]}${m[4]}`
}

/**
 * Reorder the numbered entries of a roadmap markdown file, preserving any intro before them, continuation lines and
 * indented paragraphs inside each entry, every intervening line (blank lines, headings, bullets, comments) between slots,
 * and any trailing lists or notes after them (stopping before any separate numbered list that restarts at `1.` after a
 * section heading, bullet list, or paragraph). `order` is a permutation of `0..N-1`.
 */
export function reorderRoadmapText(text: string, order: number[]): string {
  const eol = eolOf(text)
  const lines = text.split(/\r?\n/)
  type Entry = { start: number; end: number; num: number; delim: string; lines: string[] }
  const entries: Entry[] = []
  let sawBreak = false
  let fenced = false
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced
      if (entries.length > 0) sawBreak = true
      i++
      continue
    }
    if (fenced) {
      i++
      continue
    }
    const m = /^(\d+)([.)])(\s+.*)$/.exec(line)
    if (!m) {
      if (entries.length > 0 && line.trim() !== "") sawBreak = true
      i++
      continue
    }
    const num = Number(m[1])
    // A numbered list restarting at 1 after a heading, bullet list, or prose belongs to another section.
    if (entries.length > 0 && sawBreak && num === 1) break
    sawBreak = false
    const start = i
    const delim = m[2]!
    const body = [m[3]!]
    i++
    while (i < lines.length) {
      const l = lines[i]!
      if (l.trim() === "") {
        // Keep blank lines inside the entry only when followed by an indented continuation (second paragraph or sub-bullet).
        let j = i + 1
        while (j < lines.length && lines[j]!.trim() === "") j++
        if (j < lines.length && /^(?: {2,}|\t)\S/.test(lines[j]!)) {
          while (i < j) body.push(lines[i++]!)
          continue
        }
        break
      }
      if (/^\d+[.)]\s+/.test(l) || /^[-*+]\s+/.test(l) || /^#/.test(l) || /^\s*(?:```|~~~)/.test(l)) break
      body.push(l)
      i++
    }
    entries.push({ start, end: i, num, delim, lines: body })
  }
  if (entries.length === 0) throw new Error("Roadmap has no numbered entries to reorder.")
  if (order.length !== entries.length) throw new Error(`Expected ${entries.length} positions, got ${order.length}.`)
  const seen = new Set<number>()
  for (const idx of order) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= entries.length || seen.has(idx)) {
      throw new Error(`Invalid roadmap order: [${order.join(", ")}].`)
    }
    seen.add(idx)
  }
  const allOne = entries.length > 1 && entries.every((e) => e.num === 1)
  const out: string[] = [...lines.slice(0, entries[0]!.start)]
  for (let pos = 0; pos < entries.length; pos++) {
    if (pos > 0) out.push(...lines.slice(entries[pos - 1]!.end, entries[pos]!.start))
    const e = entries[order[pos]!]!
    const [head, ...rest] = e.lines
    const label = allOne ? 1 : pos + 1
    out.push(`${label}${e.delim}${head!}`, ...rest)
  }
  out.push(...lines.slice(entries[entries.length - 1]!.end))
  return out.join(eol)
}

/** Build the markdown text of a brand-new `idea` mechanic file. */
export function ideaMarkdown(input: { name: string; area: string; description: string; dependsOn?: string[] }): string {
  const name = input.name.trim().replace(/\r?\n/g, " ")
  const area = input.area.trim()
  const desc = input.description.trim()
  if (!name) throw new Error("Name is required.")
  if (!area) throw new Error("Area is required.")
  if (!desc) throw new Error("Description is required.")
  const deps = (input.dependsOn ?? []).map((d) => d.trim()).filter(Boolean)
  const head = [
    "---",
    `name: ${name}`,
    `area: ${area}`,
    "state: idea",
    ...(deps.length > 0 ? [`depends_on: [${deps.join(", ")}]`] : []),
    "---",
  ]
  return `${head.join("\n")}\n\n${desc}\n`
}

function insideRoot(root: string, relPath: string): string {
  const base = resolve(root)
  const target = resolve(base, relPath)
  if (target !== base && !target.startsWith(`${base}/`) && !target.startsWith(`${base}\\`)) {
    throw new Error(`Path escapes repository root: ${relPath}`)
  }
  return target
}

function readConfig(root: string, folder: string): Config {
  const path = insideRoot(root, `${folder}/${CONFIG}`)
  return JSON.parse(readFileSync(path, "utf8")) as Config
}

/** Set or clear `agreed` on a mechanic file on disk. Returns the repo-relative path updated. */
export function setMechanicAgreed(root: string, folder: string, id: string, date: string | null): { file: string; agreed?: string } {
  if (!ID_RE.test(id)) throw new Error(`Invalid mechanic id "${id}".`)
  const rel = `${folder}/${id}.md`
  const full = insideRoot(root, rel)
  if (!existsSync(full)) throw new Error(`Mechanic "${id}" does not exist (${rel}).`)
  const before = readFileSync(full, "utf8")
  const after = setAgreedInText(before, date)
  const parsed = parseMechanic(id, after)
  if (parsed.problems.length > 0) throw new Error(`Refusing to write invalid mechanic: ${parsed.problems.join("; ")}`)
  writeFileSync(full, after, "utf8")
  return { file: rel, ...(date !== null ? { agreed: date } : {}) }
}

/** Reorder numbered items in the configured roadmap file on disk. Rejects stale edits with HTTP 409 when `expectedHash` differs. */
export function reorderRoadmap(root: string, folder: string, order: number[], expectedHash?: string): { file: string } {
  const config = readConfig(root, folder)
  if (!config.roadmap) throw new Error("No roadmap file is configured in config.json.")
  const full = insideRoot(root, config.roadmap)
  if (!existsSync(full)) throw new Error(`Roadmap file is missing: ${config.roadmap}`)
  const before = readFileSync(full, "utf8")
  if (expectedHash !== undefined && roadmapHashOf(before) !== expectedHash) {
    throw Object.assign(
      new Error("Roadmap changed on disk since this page loaded. Refreshed — please try your reorder again."),
      { status: 409 },
    )
  }
  const after = reorderRoadmapText(before, order)
  writeFileSync(full, after, "utf8")
  return { file: config.roadmap }
}

/** Create a new `idea` mechanic file on disk after validating id, area, and dependencies. */
export function createIdeaMechanic(
  root: string,
  folder: string,
  input: { id?: string; name: string; area: string; description: string; dependsOn?: string[] },
): { id: string; file: string } {
  const config = readConfig(root, folder)
  if (!(input.area in config.areas)) {
    throw new Error(`Unknown area "${input.area}". Expected one of: ${Object.keys(config.areas).join(", ")}.`)
  }
  const id = (input.id?.trim() || slugOf(input.name)).toLowerCase()
  if (!ID_RE.test(id)) throw new Error(`Invalid mechanic id "${id}". Use lowercase letters, digits, and hyphens.`)
  const rel = `${folder}/${id}.md`
  const full = insideRoot(root, rel)
  if (existsSync(full)) throw new Error(`Mechanic "${id}" already exists (${rel}).`)
  const loaded = loadAndCheck(onDisk(root), folder)
  const known = new Set(loaded.mechanics.map((m) => m.id))
  for (const dep of input.dependsOn ?? []) {
    if (!known.has(dep)) throw new Error(`Unknown dependency "${dep}".`)
  }
  const content = ideaMarkdown(input)
  const parsed = parseMechanic(id, content)
  if (parsed.problems.length > 0) throw new Error(parsed.problems.join("; "))
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content, "utf8")
  return { id, file: rel }
}
