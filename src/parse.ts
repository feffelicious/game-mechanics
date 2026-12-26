import { STATES, type Mechanic, type State } from "./types.ts"

const LISTS = ["depends_on", "plans", "code"] as const
const WORDS = ["name", "area", "state", "agreed"] as const

const listOf = (raw: string): string[] | undefined => {
  if (!raw.startsWith("[") || !raw.endsWith("]")) return undefined
  return raw
    .slice(1, -1)
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "")
}

/**
 * Read one mechanic's file. The header is a small, strict part of YAML (`key: words`, `key: [a, b]`, a list with each
 * thing on its own `- line`, and one nested level under `owns:`), so the package needs no parser and a misspelt key is an error, never ignored.
 */
export function parseMechanic(id: string, text: string): { mechanic?: Mechanic; problems: string[] } {
  const problems: string[] = []
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!m) return { problems: ["has no header between two --- lines."] }
  const out: Mechanic = { id, name: "", area: "", state: "idea", depends_on: [], plans: [], code: [], owns: {}, body: m[2]!.trim() }
  const seen = new Set<string>()
  const said = new Set<string>()
  let inOwns = false
  let openList: string[] | undefined

  for (const line of m[1]!.split(/\r?\n/)) {
    if (line.trim() === "") continue
    const item = /^\s+- (.+)$/.exec(line)
    if (item && openList) {
      openList.push(item[1]!.trim())
      continue
    }
    openList = undefined
    const kv = /^(\s*)([a-z_]+):\s*(.*)$/.exec(line)
    if (!kv) {
      problems.push(`has a header line that is not "key: value": ${line.trim()}`)
      continue
    }
    const [, indent, key, rest] = kv as unknown as [string, string, string, string]
    const raw = rest.trim()
    const path = indent === "" ? key : `owns.${key}`
    if (seen.has(path)) problems.push(`gives "${path}" twice.`)
    seen.add(path)
    if (raw !== "") said.add(path)

    if (indent !== "") {
      const list = listOf(raw)
      if (!inOwns) problems.push(`has an indented line outside "owns": ${line.trim()}`)
      else if (!list) problems.push(`"owns.${key}" must be a list on one line, like [a, b].`)
      else out.owns[key] = list
      continue
    }
    inOwns = key === "owns"
    if (inOwns) {
      if (raw !== "") problems.push(`"owns" takes indented lists on the lines after it.`)
    } else if ((LISTS as readonly string[]).includes(key)) {
      const list = raw === "" ? (openList = []) : listOf(raw)
      if (!list) problems.push(`"${key}" must be a list: [a, b], or each on its own line after "- ".`)
      else out[key as (typeof LISTS)[number]] = list
    } else if ((WORDS as readonly string[]).includes(key)) {
      if (key !== "state") out[key as "name" | "area" | "agreed"] = raw
      else if ((STATES as readonly string[]).includes(raw)) out.state = raw as State
      else problems.push(`has the state "${raw}"; it must be one of ${STATES.join(", ")}.`)
    } else {
      problems.push(`has an unknown key "${key}".`)
    }
  }
  for (const key of ["name", "area", "state"] as const) if (!said.has(key)) problems.push(`has no "${key}".`)
  if (out.agreed !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(out.agreed)) problems.push(`"agreed" must be a date, YYYY-MM-DD.`)
  if (out.body === "") problems.push("says nothing about what players get.")
  return { mechanic: out, problems }
}
