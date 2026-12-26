import { check, type Loaded } from "./check.ts"
import type { Files } from "./files.ts"
import { parseMechanic } from "./parse.ts"
import type { Config, Found, Mechanic, Problem, Source } from "./types.ts"

export const CONFIG = "config.json"
/** Files in the mechanics' folder that are not mechanics. The roadmap is named by the config. */
const NOT_MECHANICS = ["README.md"]

export function findIn(text: string, source: Source): Found[] {
  // On Windows git may check files out with \r\n, and a pattern is written for \n.
  let slice = text.replaceAll("\r\n", "\n")
  if (source.after !== undefined) {
    const m = new RegExp(source.after, "m").exec(slice)
    if (!m) return []
    slice = slice.slice(m.index + m[0].length)
  }
  if (source.before !== undefined) {
    const m = new RegExp(source.before, "m").exec(slice)
    if (!m) return []
    slice = slice.slice(0, m.index)
  }
  return [...slice.matchAll(new RegExp(source.pattern, "gm"))].map((m) => ({
    name: m[1]!,
    file: source.file,
    ...(m.groups?.["value"] !== undefined ? { value: m.groups["value"] } : {}),
  }))
}

function configIn(text: string, file: string): Config {
  try {
    return JSON.parse(text) as Config
  } catch (e) {
    throw new Error(`${file} can't be read: ${(e as Error).message}`)
  }
}

/** Read a folder of mechanics and everything its config points at, and check them. */
export function loadAndCheck(
  files: Files,
  folder: string,
): { config: Config; mechanics: Mechanic[]; problems: Problem[]; found: Record<string, Found[]>; roadmap?: string } {
  const read = (path: string) => files.read([path])[0]!
  const { exists } = files
  const config = configIn(read(`${folder}/${CONFIG}`), `${folder}/${CONFIG}`)

  const problems: Problem[] = []
  const mechanics: Mechanic[] = []
  const ids = files
    .list(folder)
    .filter((f) => f.endsWith(".md") && !NOT_MECHANICS.includes(f) && `${folder}/${f}` !== config.roadmap)
    .map((f) => f.slice(0, -3))
  const texts = files.read(ids.map((id) => `${folder}/${id}.md`))
  for (const [i, id] of ids.entries()) {
    const file = `${folder}/${id}.md`
    const parsed = parseMechanic(id, texts[i]!)
    problems.push(...parsed.problems.map((say) => ({ file, say })))
    if (parsed.mechanic) mechanics.push(parsed.mechanic)
  }

  const found: Loaded["found"] = {}
  for (const [group, { from }] of Object.entries(config.owned)) {
    found[group] = from.flatMap((s) => (exists(s.file) ? findIn(read(s.file), s) : []))
  }
  const plans: Record<string, string> = {}
  if (config.plans && !exists(config.plans.folder)) {
    problems.push({ file: config.plans.folder, say: "is not there." })
  } else if (config.plans) {
    const { folder: from } = config.plans
    const written = files.list(from).filter((f) => f.endsWith(".md"))
    for (const [i, text] of files.read(written.map((f) => `${from}/${f}`)).entries()) plans[written[i]!] = text
  }
  const roadmap = config.roadmap !== undefined && exists(config.roadmap) ? read(config.roadmap) : undefined
  problems.push(...check({ config, folder, mechanics, found, plans, exists, ...(roadmap !== undefined ? { roadmap } : {}) }))
  return { config, mechanics, problems, found, ...(roadmap !== undefined ? { roadmap } : {}) }
}
