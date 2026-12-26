/** Where every mechanic stands on the map: a row for its area, a column for how much it builds on. Pure, no page. */
import type { Compared, Mech, Overview } from "../overview/types.ts"
import { hasGap } from "./words.ts"

/** A mechanic on the map. `gone`: not in the version shown, but its place is kept so that nothing moves. */
export type Tile = Mech & { gone?: "out" | "yet" }

export type Layout = {
  /** Every tile, in no order. */
  M: Record<string, Tile>
  ids: string[]
  /** What relies on each mechanic. */
  rev: Record<string, string[]>
  /** How many steps lie to its left. */
  depth: Record<string, number>
  wide: number
  /** The columns' widths in letters. */
  widths: number[]
}

/** One side of a comparison: the game now, with what was different then. */
export function side(P: Overview, over: Record<string, Mech | null>): Record<string, Mech> {
  const all: Record<string, Mech | null> = { ...P.mechanics, ...over }
  return Object.fromEntries(Object.entries(all).filter((e): e is [string, Mech] => e[1] !== null))
}

/** Everything reached by following `next` from a mechanic, without itself. */
export function reach(from: string, next: (id: string) => string[]): Set<string> {
  const seen = new Set<string>()
  const go = (id: string) => next(id).forEach((n) => !seen.has(n) && (seen.add(n), go(n)))
  go(from)
  seen.delete(from)
  return seen
}

const lettersOf = (word: string) => word.length

/** How many lines a name takes in a column. */
function height(name: string, width: number): number {
  let lines = 1
  let used = 0
  for (const word of name.split(" ")) {
    if (used > 0 && used + 1 + lettersOf(word) > width) {
      lines += 1
      used = lettersOf(word)
    } else used += (used > 0 ? 1 : 0) + lettersOf(word)
  }
  return lines
}

/**
 * Share the letters that fit across the map so that as few names as possible wrap: a few at a time to the column that
 * saves the most height.
 */
function share_(room: number, cells: { name: string; less: number }[][][], wide: number): number[] {
  const cost = (ws: number[]) => {
    let all = 0
    for (const row of cells) {
      const tall = row.map((cell, k) => cell.reduce((n, t) => n + 0.6 + height(t.name, ws[k]! - t.less), 0))
      const lines = row.reduce((n, cell, k) => n + cell.reduce((m, t) => m + height(t.name, ws[k]! - t.less), 0), 0)
      all += Math.max(1.5, ...tall) + lines * 0.02
    }
    return all
  }
  const ws = Array.from({ length: wide }, (_, k) =>
    Math.max(9, ...cells.flatMap((r) => r[k]!).flatMap((t) => t.name.split(" ").map((w) => lettersOf(w) + t.less))),
  )
  for (let left = room - ws.reduce((a, b) => a + b, 0); left > 0;) {
    const now = cost(ws)
    let best: { k: number; n: number; gain: number } | undefined
    for (let k = 0; k < wide; k++) {
      for (let n = 1; n <= Math.min(16, left); n++) {
        const next = cost(ws.map((w, j) => (j === k ? w + n : w)))
        if (next < now - 1e-9 && (!best || (now - next) / n > best.gain)) best = { k, n, gain: (now - next) / n }
      }
    }
    if (!best) break
    ws[best.k] = ws[best.k]! + best.n
    left -= best.n
  }
  return ws
}

/** @param room how many letters fit across the map */
export function layOut(P: Overview, room: number, D?: Compared, after = true): Layout {
  const M: Record<string, Tile> = {}
  const to = D ? side(P, D.after) : P.mechanics
  if (!D) Object.assign(M, P.mechanics)
  else {
    const from = side(P, D.before)
    const [here, there] = after ? [to, from] : [from, to]
    for (const id of Object.keys({ ...P.mechanics, ...from, ...to })) {
      M[id] = here[id] ?? { ...(there[id] ?? P.mechanics[id])!, gone: after && there[id] ? "out" : "yet" }
    }
  }
  // Both sides stand where they stand afterwards, so nothing moves when a reader goes between them.
  const placed = { ...M, ...to }
  const ids = Object.keys(M)
  const rev: Record<string, string[]> = Object.fromEntries(ids.map((id) => [id, []]))
  for (const id of ids) for (const need of M[id]!.needs) rev[need]?.push(id)
  const depth: Record<string, number> = {}
  const deep = (id: string): number => {
    if (depth[id] !== undefined) return depth[id]
    depth[id] = 0 // Two that need each other are an error the check reports; here it only has to end.
    return (depth[id] = 1 + Math.max(-1, ...placed[id]!.needs.filter((n) => placed[n]).map(deep)))
  }
  ids.forEach(deep)
  const wide = Math.max(0, ...Object.values(depth)) + 1
  const numbered = new Set(P.roadmap.map((r) => r.id))
  // The corner for gaps, the roadmap's number and an idea's circle each take some of the line.
  const less = (id: string) => (hasGap(M[id]!) ? 1.3 : 0) + (numbered.has(id) ? 1.6 : 0) + (M[id]!.state === "idea" ? 2 : 0)
  const cells = Object.keys(P.areas).map((area) =>
    Array.from({ length: wide }, (_, k) =>
      ids.filter((id) => M[id]!.area === area && depth[id] === k).map((id) => ({ name: M[id]!.name, less: less(id) })),
    ),
  )
  return { M, ids, rev, depth, wide, widths: share_(room - wide * 5, cells, wide) }
}
