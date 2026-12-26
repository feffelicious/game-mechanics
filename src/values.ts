/** What a project's code sets to something, its switches and its numbers, for the map and the note before a push. */
import type { Files } from "./files.ts"
import { findIn } from "./load.ts"
import type { Value } from "./overview/types.ts"
import type { Config, Found } from "./types.ts"

/** Names found in the code, by what the config calls them. */
export type Values = Map<string, { what: string; value?: string }>

/** What the map and the check call a name that comes from the config's `numbers`. */
export const NUMBER = "game number"

export function valuesOf(files: Files, config: Config, found: Record<string, Found[]>): Values {
  const out: Values = new Map()
  const put = (what: string, f: Found) => {
    if (!out.has(f.name)) out.set(f.name, { what, ...(f.value !== undefined ? { value: f.value.replace(/\s+/g, " ") } : {}) })
  }
  // The switches first, so that one that also stands among the numbers is a switch.
  for (const [group, { what }] of Object.entries(config.owned)) for (const f of found[group] ?? []) put(what, f)
  for (const s of config.numbers ?? []) if (files.exists(s.file)) for (const f of findIn(files.read([s.file])[0]!, s)) put(NUMBER, f)
  return out
}

export function valuesBetween(from: Values, to: Values): Value[] {
  const out: Value[] = []
  for (const name of new Set([...from.keys(), ...to.keys()])) {
    const a = from.get(name)
    const b = to.get(name)
    if (a && b && a.value === b.value) continue
    out.push({
      name,
      what: (b ?? a)!.what,
      how: !a ? "new" : !b ? "gone" : "changed",
      ...(a?.value !== undefined ? { was: a.value } : {}),
      ...(b?.value !== undefined ? { is: b.value } : {}),
    })
  }
  return out
}
