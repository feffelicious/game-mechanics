/** What lies between two versions of the game. No git and no disk, so each rule can be tested by itself. */
import { holds } from "../files.ts"
import type { Config, Problem } from "../types.ts"
import { valuesBetween, type Values } from "../values.ts"
import type { Compared, Loose, Mech, PlanDiff, PlanDoc, Size, Stated } from "./types.ts"

/** From this many per cent of a change's lines, a mechanic is a large part of it. */
export const MUCH = 10
/** Over a long stretch nearly everything relies on something that changed. From this share of the game, it isn't marked. */
const NEARLY_ALL = 2 / 3

/** One version of the game. */
export type Side = {
  /** Whether it has mechanic files. If not, `mechanics` are today's, as far as the code shows they were there. */
  told: boolean
  mechanics: Record<string, Mech>
  /** Parsed plan documents on this side, by repo-relative path. */
  plans?: Record<string, PlanDoc>
  values: Values
  problems: Problem[]
  has: (path: string) => boolean
}

export type Changed = { path: string; lines: number }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export const portion = (n: number, of: number) => Math.round((n / Math.max(1, of)) * 100)

/** What a person would call edited: the words, a section, what it needs or the day it was agreed. */
function edits(a: Mech, b: Mech): string[] {
  const out: string[] = []
  if (a.name !== b.name) out.push("name")
  if (!same([a.text, a.points], [b.text, b.points])) out.push("text")
  const titles = [...new Set([...a.sections, ...b.sections].map((s) => s.title))]
  for (const t of titles)
    if (
      !same(
        a.sections.find((s) => s.title === t),
        b.sections.find((s) => s.title === t),
      )
    )
      out.push(t)
  if (!same(a.needs, b.needs)) out.push("what it needs")
  if (a.agreed !== b.agreed) out.push("the day it was agreed")
  return out
}

function statedBetween(from: Record<string, Mech>, to: Record<string, Mech>): Stated[] {
  const out: Stated[] = []
  for (const id of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const a = from[id]
    const b = to[id]
    if (!a) out.push({ id, how: "added" })
    else if (!b) out.push({ id, how: "removed" })
    else {
      const edited = edits(a, b)
      const before = edited.includes("text") ? { before: [...a.text, ...a.points] } : {}
      if (a.state !== b.state) out.push({ id, how: "state", was: a.state, edited, ...before })
      else if (edited.length > 0) out.push({ id, how: "words", edited, ...before })
    }
  }
  return out
}

/** The mechanics that are not as they are `now`; null where one isn't there. */
function overlay(side: Record<string, Mech>, now: Record<string, Mech>): Record<string, Mech | null> {
  const out: Record<string, Mech | null> = {}
  for (const id of new Set([...Object.keys(side), ...Object.keys(now)])) if (!same(side[id], now[id])) out[id] = side[id] ?? null
  return out
}

/**
 * @param changed every file that differs, tests and documents included
 * @param whole whether to mark what relies on a change however much of the game that is: yes for one proposed change
 */
export function compare(config: Config, now: Record<string, Mech>, from: Side, to: Side, changed: Changed[], whole: boolean): Compared<Mech, PlanDoc> {
  const isGame = config.game_code === undefined ? () => false : (f: string) => new RegExp(config.game_code!).test(f)
  const game = changed.filter((c) => isGame(c.path))
  const lines = game.reduce((n, c) => n + c.lines, 0)
  const either: Record<string, Mech> = { ...from.mechanics, ...to.mechanics }
  const ids = Object.keys(either)
  const owns = (id: string, path: string) => holds(to.mechanics[id]?.code ?? [], path) || holds(from.mechanics[id]?.code ?? [], path)
  const sharedPaths = Object.values(config.shared ?? {}).flat()

  const loose: Loose[] = []
  const parts: Record<string, { path: string; lines: number; owners: number }[]> = {}
  for (const c of game) {
    const owners = ids.filter((id) => owns(id, c.path))
    for (const id of owners) (parts[id] ??= []).push({ ...c, owners: owners.length })
    if (owners.length > 0) continue
    const file = !from.has(c.path) ? ("new" as const) : !to.has(c.path) ? ("gone" as const) : undefined
    loose.push({ ...c, shared: holds(sharedPaths, c.path), ...(file ? { file } : {}) })
  }
  loose.sort((a, b) => b.lines - a.lines)

  const size: Record<string, Size> = {}
  for (const [id, all] of Object.entries(parts)) {
    const top = [...all].sort((a, b) => b.lines / b.owners - a.lines / a.owners)[0]!
    size[id] = {
      lines: all.reduce((n, p) => n + p.lines, 0),
      share: all.reduce((n, p) => n + p.lines / p.owners, 0),
      files: all.length,
      top: top.path,
      topOthers: top.owners - 1,
      split: all.every((p) => p.owners > 1) ? "all" : all.some((p) => p.owners > 1) ? "some" : "none",
    }
  }

  const told = from.told && to.told
  const stated = told ? statedBetween(from.mechanics, to.mechanics) : []
  const appeared = told ? [] : Object.keys(to.mechanics).filter((id) => !from.mechanics[id])
  const flipped: Compared["flipped"] = {}
  if (!told) {
    for (const [id, m] of Object.entries(to.mechanics)) {
      const was = from.mechanics[id]
      if (was && was.state !== m.state && m.switches.some((s) => s.value !== undefined)) flipped[id] = m.state === "live" ? "on" : "off"
    }
  }

  const mark: Compared["mark"] = {}
  for (const [id, s] of Object.entries(size)) if (to.mechanics[id]) mark[id] = portion(s.share, lines) >= MUCH ? "big" : "small"
  for (const s of stated) mark[s.id] = s.how === "words" ? (mark[s.id] ?? "small") : "big"
  for (const id of [...appeared, ...Object.keys(flipped)]) mark[id] = "big"
  const hit = Object.keys(mark)
  const may = Object.keys(to.mechanics).filter((id) => !mark[id] && to.mechanics[id]!.needs.some((n) => mark[n]))
  const most = !whole && hit.length + may.length > Object.keys(to.mechanics).length * NEARLY_ALL
  if (!most) for (const id of may) mark[id] = "may"

  // Its state or its words are what a person would read again, so an edit to either counts as looked after.
  const said = new Set(stated.map((s) => s.id))
  const planFiles = new Set(changed.map((c) => c.path))
  const planDiffs: Record<string, PlanDiff> = {}
  const fromPlans = from.plans ?? {}
  const toPlans = to.plans ?? {}
  for (const path of new Set([...Object.keys(fromPlans), ...Object.keys(toPlans)])) {
    if (!same(fromPlans[path], toPlans[path])) {
      planDiffs[path] = {
        ...(fromPlans[path] ? { before: fromPlans[path] } : {}),
        ...(toPlans[path] ? { after: toPlans[path] } : {}),
      }
    }
  }
  return {
    before: overlay(from.mechanics, now),
    after: overlay(to.mechanics, now),
    told,
    stated,
    size,
    lines,
    files: game.length,
    loose,
    values: valuesBetween(from.values, to.values),
    appeared,
    flipped,
    plans: Object.keys(to.mechanics).filter((id) => !said.has(id) && to.mechanics[id]!.plans.some((p) => planFiles.has(p))),
    ...(Object.keys(planDiffs).length > 0 ? { planDiffs } : {}),
    mark,
    most,
    still: told ? Object.keys(size).filter((id) => from.mechanics[id] && to.mechanics[id] && !said.has(id)) : [],
    unknowable: (config.unknowable ?? [])
      .map((u) => ({ say: u.say, files: game.filter((c) => holds(u.paths, c.path)).length }))
      .filter((u) => u.files > 0),
  }
}
