/** Finding a mechanic by its name or by what it does. Pure, no page. */
import type { Mech, Overview } from "../overview/types.ts"
import { areaName, type Layout } from "./map.ts"
import { begins, hasGap, plain, type Lit } from "./words.ts"

/** Everything a mechanic's file says, without its marks. */
export const saidOf = (m: Mech) => [...m.text, ...m.points, ...m.sections.flatMap((s) => [...s.text, ...s.points])].map(plain)

/** The words looked for, each cut to where its endings begin: "building" finds "built" no, "builds" yes. */
export const stemsOf = (q: string) =>
  q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1)
    .map((w) => (w.length > 4 ? w.replace(/(ies|ing|es|ed|s|y)$/, "") : w))

export type Hits = { ids: string[]; stems: string[]; loose: boolean }

/** Best first. `loose`: nothing has all of the words, so these have some. */
export function search(P: Overview, g: Layout, q: string): Hits {
  const stems = stemsOf(q)
  if (stems.length === 0) return { ids: [], stems, loose: false }
  const textOf = (id: string) => {
    const m = g.M[id]!
    const said = saidOf(m).join(" ")
    const meta = [id, ...m.plans, ...m.code, ...m.switches.map((s) => s.name), areaName(P, m.area)].join(" ").replace(/[-_/.]/g, " ")
    return { m, said, meta }
  }
  const cache = new Map(g.ids.map((id) => [id, textOf(id)]))
  const worth = (id: string, stem: string) => {
    const { m, said, meta } = cache.get(id)!
    if (begins(m.name, stem)) return 10
    if (begins(said, stem)) return 3
    return begins(meta, stem) ? 1 : 0
  }
  const each = stems.map((stem) => {
    const scores = g.ids.map((id) => worth(id, stem))
    if (stem.length >= 3 && scores.every((v) => v === 0)) {
      return g.ids.map((id) => {
        const { m, said, meta } = cache.get(id)!
        return `${m.name} ${said} ${meta}`.toLowerCase().includes(stem) ? 0.5 : 0
      })
    }
    return scores
  })
  const all = g.ids.map((id, i) => ({ id, each: each.map((col) => col[i]!) }))
  // A word that few mechanics have says more than one that most of them have.
  const rare = stems.map((_, k) => Math.log(1 + all.length / (1 + all.filter((r) => r.each[k]! > 0).length)) ** 2)
  const sum = (r: { each: number[] }) => r.each.reduce((n, v, k) => n + v * rare[k]!, 0)
  const full = all.filter((r) => r.each.every((v) => v > 0))
  const enough = Math.max(0.01, ...all.map(sum)) * 0.45
  const kept = full.length > 0 ? full : all.filter((r) => sum(r) >= enough)
  return { ids: kept.sort((a, b) => sum(b) - sum(a)).map((r) => r.id), stems, loose: full.length === 0 }
}

export const inState = (g: Layout, lit: Lit) =>
  g.ids.filter((id) => !g.M[id]!.gone && (lit === "gaps" ? hasGap(g.M[id]!) : g.M[id]!.state === lit))
