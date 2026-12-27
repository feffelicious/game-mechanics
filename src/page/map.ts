/** The game as the wall shows it: every mechanic of a version, and what is tied to what. Pure, no page. */
import type { Compared, Mech, Overview } from "../overview/types.ts"
import { LITS } from "./words.ts"

/**
 * A mechanic on the wall. `gone`: not in the version shown, but its place is kept so that nothing moves. It then needs
 * nothing: what it needs in the other version is in `placed`.
 */
export type Tile = Mech & { gone?: "out" | "yet" }

export type Layout = {
  M: Record<string, Tile>
  /** Every mechanic, area by area, and in each what players have first and what was cut last. */
  ids: string[]
  /** What relies on each mechanic. */
  rev: Record<string, string[]>
  /** The areas something stands in, in the config's order. */
  areas: string[]
  /** For places only, and so the same on both sides of a comparison: the name, the area and the ties of either side. */
  placed: Record<string, { name: string; area: string; needs: string[]; rev: string[] }>
}

/** How many colours there are before they start over (page.css: a0 to a9). */
const COLOURS = 10
export const paintOf = (P: Overview, area: string) => `a${Math.max(0, areasOf(P).indexOf(area)) % COLOURS}`

/** The config's areas, then any that a file names and the config doesn't: the check reports it, and nothing goes missing here. */
const areasOf = (P: Overview) => [...new Set([...Object.keys(P.areas), ...Object.values(P.mechanics).map((m) => m.area)])]
export const areaName = (P: Overview, area: string) => P.areas[area] ?? area

/** One mechanic from a comparison overlay, resolving pooled snapshot indices. */
export const mechAt = (P: Overview, over: Record<string, Mech | number | null>, id: string): Mech | null | undefined => {
  const v = over[id]
  return typeof v === "number" ? P.pool?.[v] : v
}

/** One side of a comparison: the game now, with what was different then. */
export function side(P: Overview, over: Record<string, Mech | number | null>): Record<string, Mech> {
  const out: Record<string, Mech> = { ...P.mechanics }
  for (const id of Object.keys(over)) {
    const m = mechAt(P, over, id)
    if (m === null) delete out[id]
    else if (m !== undefined) out[id] = m
  }
  return out
}

export function layOut(P: Overview, D?: Compared<Mech | number>, after = true): Layout {
  const M: Record<string, Tile> = {}
  const to = D ? side(P, D.after) : P.mechanics
  const from = D ? side(P, D.before) : P.mechanics
  const [here, there] = after ? [to, from] : [from, to]
  for (const id of Object.keys({ ...P.mechanics, ...from, ...to }))
    M[id] = here[id] ?? { ...(there[id] ?? P.mechanics[id])!, needs: [], gone: after && there[id] ? "out" : "yet" }

  const all = Object.keys(M)
  // Both sides stand where they stand afterwards, so nothing moves when a reader goes between them.
  const home = (id: string) => to[id] ?? M[id]!
  const known = [...new Set([...areasOf(P), ...all.map((id) => home(id).area)])]
  const areas = known.filter((a) => all.some((id) => home(id).area === a))
  // By the state it has in the game now, so that a note stays where it is when a change that turns it live is opened.
  const states = Object.keys(LITS)
  const rank = (id: string) => states.indexOf((P.mechanics[id] ?? home(id)).state)
  const ids = areas.flatMap((a) => all.filter((id) => home(id).area === a).sort((x, y) => rank(x) - rank(y)))
  const inOrder = (some: Iterable<string>) => {
    const has = new Set(some)
    return ids.filter((id) => has.has(id))
  }
  const users = (needs: (id: string) => string[]) => {
    const out: Record<string, string[]> = Object.fromEntries(ids.map((id) => [id, []]))
    for (const id of ids) for (const need of needs(id)) if (need !== id) out[need]?.push(id)
    return out
  }
  const ever = (id: string) => inOrder([...(from[id]?.needs ?? []), ...(to[id]?.needs ?? [])].filter((n) => n !== id))
  const everUsed = users(ever)
  return {
    M,
    ids,
    rev: users((id) => M[id]!.needs),
    areas,
    placed: Object.fromEntries(ids.map((id) => [id, { name: home(id).name, area: home(id).area, needs: ever(id), rev: everUsed[id]! }])),
  }
}
