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

export type Hits = { ids: string[]; stems: string[]; loose: boolean; kind?: "code" | "part"; why?: Record<string, string[]> }

const rankHits = (ids: string[], stems: string[], each: number[][]) => {
  const all = ids.map((id, i) => ({ id, each: each.map((col) => col[i]!) }))
  // A word that few mechanics have says more than one that most of them have.
  const rare = stems.map((_, k) => Math.log(1 + all.length / (1 + all.filter((r) => r.each[k]! > 0).length)) ** 2)
  const sum = (r: { each: number[] }) => r.each.reduce((n, v, k) => n + v * rare[k]!, 0)
  const full = all.filter((r) => r.each.every((v) => v > 0))
  const someHit = all.filter((r) => r.each.some((v) => v > 0))
  if (someHit.length === 0) return { ids: [], loose: false }
  const enough = Math.max(0.01, ...someHit.map(sum)) * 0.45
  const kept = full.length > 0 ? full : someHit.filter((r) => sum(r) >= enough)
  return { ids: kept.sort((a, b) => sum(b) - sum(a)).map((r) => r.id), loose: full.length === 0 }
}

/** Best first. `loose`: nothing has all of the words, so these have some. */
export function search(P: Overview, g: Layout, q: string): Hits {
  const stems = stemsOf(q)
  if (stems.length === 0) return { ids: [], stems, loose: false }
  const hasSlash = q.includes("/")
  const codeKey = (p: string) => (hasSlash ? p : (p.replace(/\/$/, "").split("/").pop() ?? p))
  const norm = (s: string) => s.replace(/[-_/.]/g, " ")

  const primary = stems.map((stem) =>
    g.ids.map((id) => {
      const m = g.M[id]!
      if (begins(m.name, stem)) return 10
      if (begins(saidOf(m).join(" "), stem)) return 3
      return begins([id, ...m.plans, areaName(P, m.area)].join(" ").replace(/[-_/]/g, " "), stem) ? 1 : 0
    }),
  )
  const direct = rankHits(g.ids, stems, primary)
  if (direct.ids.length > 0 && !direct.loose) return { ...direct, stems }

  // Fallback 1: code paths (filename unless query includes "/") and switch names.
  const codeScores = stems.map((stem) =>
    g.ids.map((id) => {
      const m = g.M[id]!
      const codes = m.code.map((p) => norm(codeKey(p)))
      const switches = m.switches.map((s) => norm(s.name))
      return codes.some((c) => begins(c, stem)) || switches.some((w) => begins(w, stem)) ? 1 : 0
    }),
  )
  const byCode = rankHits(g.ids, stems, codeScores)
  if (byCode.ids.length > 0 && (direct.ids.length === 0 || !byCode.loose)) {
    const why: Record<string, string[]> = {}
    for (const id of byCode.ids) {
      const m = g.M[id]!
      const hits: string[] = []
      for (const p of m.code) if (stems.some((stem) => begins(norm(codeKey(p)), stem))) hits.push(`Code: ${p}`)
      for (const sw of m.switches) if (stems.some((stem) => begins(norm(sw.name), stem))) hits.push(`Switch: ${sw.name}`)
      why[id] = hits
    }
    return { ...byCode, stems, kind: "code", why }
  }
  if (direct.ids.length > 0) return { ...direct, stems }

  // Fallback 2: substring match anywhere (only when at least one stem has length >= 3).
  const longStems = stems.filter((s) => s.length >= 3)
  if (longStems.length === 0) return { ids: [], stems, loose: false }
  const partScores = stems.map((stem) =>
    g.ids.map((id) => {
      if (stem.length < 3) return 0
      const m = g.M[id]!
      const hay = [
        m.name,
        ...saidOf(m),
        id,
        ...m.plans,
        ...m.code.map(codeKey),
        ...m.switches.map((s) => s.name),
        areaName(P, m.area),
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(stem) ? 0.5 : 0
    }),
  )
  const byPart = rankHits(g.ids, stems, partScores)
  if (byPart.ids.length === 0) return { ids: [], stems, loose: false }
  const why: Record<string, string[]> = {}
  for (const id of byPart.ids) {
    const m = g.M[id]!
    const has = (t: string) => longStems.some((stem) => t.toLowerCase().includes(stem))
    const sentences = saidOf(m)
      .flatMap((t) => t.split(/(?<=[.!?])\s+/))
      .filter(has)
    if (sentences.length > 0) why[id] = sentences.slice(0, 2)
    else {
      const lines: string[] = []
      if (has(m.name)) lines.push(m.name)
      for (const p of m.code) if (has(codeKey(p))) lines.push(`Code: ${p}`)
      for (const sw of m.switches) if (has(sw.name)) lines.push(`Switch: ${sw.name}`)
      for (const pl of m.plans) if (has(pl)) lines.push(`Plan: ${pl}`)
      if (lines.length === 0 && has(id)) lines.push(`Id: ${id}`)
      if (lines.length === 0 && has(areaName(P, m.area))) lines.push(`Area: ${areaName(P, m.area)}`)
      why[id] = lines
    }
  }
  return { ...byPart, stems, kind: "part", why }
}

export const inState = (g: Layout, lit: Lit) =>
  g.ids.filter((id) => !g.M[id]!.gone && (lit === "gaps" ? hasGap(g.M[id]!) : g.M[id]!.state === lit))
