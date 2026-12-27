/** Everything the page shows, from the main branch, its history and the open changes. */
import { roadmapHashOf } from "../edit.ts"
import { holds, inCommit, onDisk, type Files } from "../files.ts"
import { CONFIG, findIn, loadAndCheck } from "../load.ts"
import { parseMechanic } from "../parse.ts"
import type { Config, Found, Mechanic, Source } from "../types.ts"
import { valuesOf } from "../values.ts"
import { answersOf } from "./answers.ts"
import { compare, type Side } from "./compare.ts"
import { mechOf, noticeOf, planOf, roadmapOf, saysOf } from "./describe.ts"
import type { Pull, Repo } from "./repo.ts"
import type { Change, LocalView, Mech, Overview, PlanDoc, Step } from "./types.ts"

/** Changes that went in which the page can open one by one. A longer absence is still compared whole. */
const MOST_STEPS = 150
const WEEK = 7 * 86_400_000

/** A pattern with a `value` finds switches; a group with one such pattern is a group of switches. */
const isSwitches = (from: Source[]) => from.some((s) => s.pattern.includes("(?<value>"))
const byId = <T extends { id: string }>(all: T[]) => Object.fromEntries(all.map((m) => [m.id, m]))

type Version = Side & { files: Files; raw: Mechanic[]; config: Config; found: Record<string, Found[]>; roadmap?: string }

export type Asked = {
  repo: Repo
  folder: string
  /** The commit to show, and what its branch is called. */
  now: string
  branch: string
  /** Include the local working tree diff against `now` (`Overview.local`). */
  includeLocal?: boolean
  /** When `"local"`, populate the main wall from disk instead of `now`. */
  source?: "main" | "local"
  pulls?: Pull[]
  pullsMissing?: string
  stale?: string
  /** The commit that was shown last time. */
  last?: string
  links: string
  page?: string
  made: string
  say?: (words: string) => void
}

export function collect(asked: Asked): Overview {
  const { repo, folder, say = () => {} } = asked
  const kept = new Map<string, Version>()

  const mechsOf = (raw: Mechanic[], config: Config, found: Record<string, Found[]>): Record<string, Mech> => {
    const ids = new Set(raw.map((m) => m.id))
    const groups = Object.entries(config.owned)
      .filter(([, g]) => isSwitches(g.from))
      .map(([k]) => k)
    return Object.fromEntries(raw.map((m) => [m.id, mechOf(m, folder, ids, config.plans?.folder ?? folder, found, groups)]))
  }

  const plansOf = (rawPlans: Record<string, string>, config: Config, ids: ReadonlySet<string>): Record<string, PlanDoc> => {
    const planDir = config.plans?.folder
    if (!planDir) return {}
    const ignored = new Set(config.plans?.ignore ?? [])
    return Object.fromEntries(
      Object.entries(rawPlans)
        .filter(([name]) => !ignored.has(name))
        .map(([name, text]) => {
          const path = `${planDir}/${name}`
          return [path, planOf(path, text, folder, ids)]
        }),
    )
  }

  const fromFiles = (files: Files): Version => {
    const { mechanics: raw, plans: rawPlans, ...l } = loadAndCheck(files, folder)
    const ids = new Set(raw.map((m) => m.id))
    return {
      ...l,
      files,
      raw,
      told: true,
      has: files.exists,
      values: valuesOf(files, l.config, l.found),
      mechanics: mechsOf(raw, l.config, l.found),
      plans: plansOf(rawPlans, l.config, ids),
    }
  }

  /** The game at a commit, or in a tree that a merge would make. */
  const version = (at: string): Version => {
    const before = kept.get(at)
    if (before) return before
    const files = inCommit(repo.root, at)
    let made: Version
    if (files.exists(`${folder}/${CONFIG}`)) {
      made = fromFiles(files)
    } else {
      // From before the mechanics had files: today's words, and only what the code itself can say about then.
      const { config, raw } = mainNow
      const namesIn = (s: Source) => (files.exists(s.file) ? findIn(files.read([s.file])[0]!, s) : [])
      const found = Object.fromEntries(Object.entries(config.owned).map(([group, { from }]) => [group, from.flatMap(namesIn)]))
      const mechanics: Record<string, Mech> = {}
      for (const [id, m] of Object.entries(mechsOf(raw, config, found))) {
        if (m.code.length > 0 && !m.code.some(files.exists)) continue
        const read = m.switches.filter((s) => s.value !== undefined)
        // A switch that wasn't there yet had nothing to switch on.
        const unread = mainNow.mechanics[id]!.switches.some((s) => s.value !== undefined) && read.length === 0
        const on = read.every((s) => s.value === "true")
        if (!unread) mechanics[id] = read.length === 0 ? m : { ...m, state: on ? "live" : m.state === "live" ? "off" : m.state }
      }
      made = { files, told: false, raw, config, found, problems: [], has: files.exists, values: valuesOf(files, config, found), mechanics }
    }
    kept.set(at, made)
    return made
  }

  if (!inCommit(repo.root, asked.now).exists(`${folder}/${CONFIG}`)) throw new Error(`There is no ${folder}/${CONFIG} on ${asked.branch}.`)
  const mainNow: Version = version(asked.now)
  const diskFiles = asked.includeLocal || asked.source === "local" ? onDisk(repo.root) : undefined
  const diskNow: Version | undefined = diskFiles?.exists(`${folder}/${CONFIG}`) ? fromFiles(diskFiles) : undefined
  const now: Version = asked.source === "local" && diskNow ? diskNow : mainNow
  const { config } = now
  const game = config.game_code === undefined ? () => false : (f: string) => new RegExp(config.game_code!).test(f)
  const between = (a: string, b: string, whole: boolean) =>
    compare(config, now.mechanics, version(a), version(b), repo.changed(a, b), whole)

  // ── What went in since the last look ──────────────────────────────────────────────────────────────────────────────
  const pool: Mech[] = []
  const poolAt = new Map<string, number>()
  const intern = (side: Record<string, Mech | null>): Record<string, Mech | number | null> =>
    Object.fromEntries(
      Object.entries(side).map(([id, m]) => {
        if (m === null) return [id, null]
        const key = JSON.stringify(m)
        let idx = poolAt.get(key)
        if (idx === undefined) {
          idx = pool.length
          pool.push(m)
          poolAt.set(key, idx)
        }
        return [id, idx]
      }),
    )
  const planPool: PlanDoc[] = []
  const planPoolAt = new Map<string, number>()
  const internPlan = (doc: PlanDoc): number => {
    const key = JSON.stringify(doc)
    let idx = planPoolAt.get(key)
    if (idx === undefined) {
      idx = planPool.length
      planPool.push(doc)
      planPoolAt.set(key, idx)
    }
    return idx
  }
  const internPlanDiffs = (diffs: Record<string, { before?: PlanDoc; after?: PlanDoc }> | undefined) =>
    diffs
      ? Object.fromEntries(
          Object.entries(diffs).map(([path, d]) => [
            path,
            {
              ...(d.before ? { before: internPlan(d.before) } : {}),
              ...(d.after ? { after: internPlan(d.after) } : {}),
            },
          ]),
        )
      : undefined
  const watchedOf = (c: Config) =>
    new Set([
      ...Object.values(c.owned).flatMap((g) => g.from.map((s) => s.file)),
      ...(c.numbers ?? []).map((s) => s.file),
    ])

  const history = repo.commits(asked.now, "-n", "2000")
  const lastAt = asked.last === undefined ? -1 : history.findIndex((c) => c.id === asked.last)
  const looked = lastAt > 0
  const weekAgo = Date.parse(history[0]!.at) - WEEK
  const aWeek = history.findIndex((c) => Date.parse(c.at) <= weekAgo)
  const sinceAt = looked ? lastAt : aWeek >= 0 ? aWeek : history.length - 1
  const steps: Step[] = []
  const short = (id: string) => id.slice(0, 8)
  if (sinceAt > 0) say(`Reading ${Math.min(sinceAt, MOST_STEPS)} changes that went in…`)
  for (const [i, c] of history.slice(0, Math.min(sinceAt, MOST_STEPS)).entries()) {
    const prevId = history[i + 1]!.id
    const changed = repo.changed(prevId, c.id)
    const to = kept.get(c.id)
    if (to?.told && !kept.has(prevId)) {
      if (changed.length === 0) kept.set(prevId, to)
      else {
        const plansPrefix = to.config.plans?.folder ? `${to.config.plans.folder}/` : undefined
        const watched = watchedOf(to.config)
        const touchesWatched = changed.some(
          (f) => f.path.startsWith(`${folder}/`) || (plansPrefix !== undefined && f.path.startsWith(plansPrefix)) || watched.has(f.path),
        )
        if (!touchesWatched && repo.git("diff", "--diff-filter=ADCR", "--name-only", prevId, c.id).trim() === "") kept.set(prevId, to)
      }
    }
    const raw = compare(config, now.mechanics, version(prevId), version(c.id), changed, false)
    const planDiffs = internPlanDiffs(raw.planDiffs)
    const compared = { ...raw, before: intern(raw.before), after: intern(raw.after), ...(planDiffs ? { planDiffs } : {}) }
    const { id, at, title, number } = c
    steps.push({ id: short(id), at, title, ...(number !== undefined ? { number } : {}), compared })
  }
  const since = history[sinceAt]
  // Over many changes nearly every plan is edited, and that changes nothing in the game.
  const together = () => ({ ...between(since!.id, asked.now, false), plans: [] })
  const ends = sinceAt > 0 && since ? { id: short(since.id), count: sinceAt, at: since.at, looked, compared: together() } : undefined

  // ── The open changes ──────────────────────────────────────────────────────────────────────────────────────────────
  const here = (p: Pull) => repo.ask("rev-parse", "--verify", "--quiet", `${p.head}^{commit}`) !== undefined
  const pulls = (asked.pulls ?? []).filter(here)
  const unfetched = (asked.pulls ?? []).filter((p) => !here(p)).map((p) => `#${p.number}`)
  const changesMissing = asked.pullsMissing ?? (unfetched.length > 0 ? `Not fetched, and so not here: ${unfetched.join(", ")}.` : undefined)
  if (pulls.length > 0) say(`Trying ${pulls.length} open changes on the game as it is…`)
  const own = new Map(pulls.map((p) => [p.number, new Set(repo.git("rev-list", `${asked.now}..${p.head}`).split("\n"))]))
  /** The open changes whose work is in this one: its base branch, or a head among its commits. The nearest only. */
  const onOf = (p: Pull): Pull[] => {
    const all = pulls.filter((q) => (q.head === p.head ? q.number < p.number : q.headRef === p.baseRef || own.get(p.number)!.has(q.head)))
    return all.filter((q) => !all.some((r) => r !== q && own.get(r.number)!.has(q.head)))
  }
  const under = new Map(pulls.map((p) => [p.number, onOf(p)]))
  const blocks = (conflicts: string[]) => conflicts.some((f) => game(f) || f.startsWith(`${folder}/`))
  /** What an open change is compared with: the game now, with the changes it builds on already in it. */
  const groundOf = (p: Pull, above: Pull[] = []): string =>
    under.get(p.number)!.reduce((ground, q) => {
      // Two that each aim at the other's branch build on nothing.
      if (above.includes(q)) return ground
      const at = ground === asked.now ? groundOf(q, [...above, p]) : ground
      const m = repo.merge(at, q.head)
      return blocks(m.conflicts) ? ground : repo.pretend(m.tree, at, q.head)
    }, asked.now)
  /** Where a change's own work starts, on its own branch: after that of the changes it builds on. */
  const startOf = (p: Pull, base: string): string =>
    under.get(p.number)!.reduce((start, q, i) => {
      const shared = repo.base(q.head, p.head) ?? base
      if (i === 0) return shared
      const m = repo.merge(start, shared)
      return m.conflicts.length > 0 ? start : repo.pretend(m.tree, start, shared)
    }, base)

  const changes: Change[] = []
  for (const p of pulls) {
    const ground = groundOf(p)
    const base = repo.base(asked.now, p.head) ?? asked.now
    const merged = repo.merge(ground, p.head)
    const from = version(ground)
    let to: Version
    let changed: ReturnType<Repo["changed"]>
    if (!blocks(merged.conflicts)) {
      to = version(merged.tree)
      changed = repo.changed(ground, merged.tree)
    } else {
      // It can't be put into the game as it is, so what its author changed is laid over today's mechanics instead.
      const start = startOf(p, base)
      changed = repo.changed(start, p.head)
      to = laidOver(from, version(start), version(p.head), changed)
    }
    const compared = compare(config, now.mechanics, from, to, changed, true)
    const says = saysOf(p.body)
    const answers = answersOf(p.body, { ...from.mechanics, ...to.mechanics }, folder)
    const known = new Set(from.problems.map((x) => x.file + x.say))
    const breaks = to.problems
      .filter((x) => !known.has(x.file + x.say) && !merged.conflicts.includes(x.file))
      .map((x) => `\`${x.file}\`: ${x.say}`)
    const { number, title, draft, opened } = p
    changes.push({
      number,
      title,
      draft,
      opened,
      on: under.get(number)!.map((q) => q.number),
      notice: noticeOf(says, compared.files > 0 || config.game_code === undefined),
      ...(says ? { says } : {}),
      ...(answers ? { answers } : {}),
      breaks,
      conflicts: merged.conflicts,
      ...(blocks(merged.conflicts) ? { apart: true as const } : {}),
      against: [],
      behind: Number(repo.ask("rev-list", "--count", "--first-parent", `${base}..${asked.now}`) ?? 0),
      compared,
    })
  }

  // Two changes can only conflict where both change the same file.
  if (pulls.length > 1) say("Looking for changes that can't go in together…")
  const files = new Map(
    pulls.map((p) => [p.number, new Set(repo.changed(repo.base(asked.now, p.head) ?? asked.now, p.head).map((c) => c.path))]),
  )
  for (const [i, p] of pulls.entries()) {
    for (const q of pulls.slice(i + 1)) {
      if (own.get(p.number)!.has(q.head) || own.get(q.number)!.has(p.head)) continue
      if (![...files.get(p.number)!].some((f) => files.get(q.number)!.has(f))) continue
      const { conflicts } = repo.merge(p.head, q.head)
      if (conflicts.length === 0) continue
      changes[i]!.against.push({ number: q.number, files: conflicts })
      changes.find((c) => c.number === q.number)!.against.push({ number: p.number, files: conflicts })
    }
  }

  const ids = new Set(Object.keys(now.mechanics))
  const road = now.roadmap === undefined ? { rows: [], todo: [] } : roadmapOf(now.roadmap, folder, ids)
  const loose = now.files.all().filter(
    (f) =>
      game(f) &&
      !holds(
        now.raw.flatMap((m) => m.code),
        f,
      ),
  )
  const shared = loose.filter((f) => holds(Object.values(config.shared ?? {}).flat(), f)).length
  const idOf = (file: string, knownIds = ids) =>
    file.startsWith(`${folder}/`) && knownIds.has(file.slice(folder.length + 1, -3)) ? { id: file.slice(folder.length + 1, -3) } : {}
  let local: LocalView | undefined
  if (diskNow) {
    const localChanged = repo.changedWorktree(asked.now)
    const localIds = new Set(Object.keys(diskNow.mechanics))
    local = {
      branch: repo.branch(),
      dirty: repo.isDirty(),
      changedFiles: localChanged.length,
      problems: diskNow.problems.map((x) => ({ ...idOf(x.file, localIds), ...x })),
      compared: compare(diskNow.config, now.mechanics, mainNow, diskNow, localChanged, true),
    }
  }
  const hasPlans = now.plans && Object.keys(now.plans).length > 0
  return {
    title: config.title,
    project: repo.project(folder, asked.page),
    made: asked.made,
    main: { name: asked.branch, commit: short(history[0]!.id), at: history[0]!.at },
    ...(asked.source !== undefined ? { source: asked.source } : {}),
    ...(asked.stale !== undefined ? { stale: asked.stale } : {}),
    links: asked.links,
    ...(asked.page !== undefined ? { repo: asked.page } : {}),
    folder,
    ...(config.plans?.folder !== undefined ? { plansFolder: config.plans.folder } : {}),
    areas: config.areas,
    mechanics: now.mechanics,
    ...(hasPlans ? { plans: now.plans } : {}),
    roadmap: road.rows,
    ...(now.roadmap !== undefined ? { roadmapHash: roadmapHashOf(now.roadmap) } : {}),
    todo: road.todo,
    problems: now.problems.map((x) => ({ ...idOf(x.file), ...x })),
    owned: Object.values(config.owned).map((g) => g.what),
    ...(config.game_code !== undefined && config.shared !== undefined
      ? { code: { files: now.files.all().filter(game).length, shared, unowned: loose.length - shared } }
      : {}),
    ...(config.game_code === undefined ? { blind: true as const } : {}),
    changes: changes.reverse(),
    ...(changesMissing !== undefined ? { changesMissing } : {}),
    ...(ends ? { since: ends } : {}),
    ...(local ? { local } : {}),
    steps,
    ...(pool.length > 0 ? { pool } : {}),
    ...(planPool.length > 0 ? { planPool } : {}),
  }

  /** `from` with only what a change's author altered between `start` and `head`. */
  function laidOver(from: Version, start: Version, head: Version, changed: { path: string }[]): Version {
    const raw = byId(from.raw)
    for (const { path } of changed) {
      if (!path.startsWith(`${folder}/`) || !path.endsWith(".md")) continue
      const id = path.slice(folder.length + 1, -3)
      if (!head.files.exists(path)) delete raw[id]
      else if (head.told && head.raw.some((m) => m.id === id)) raw[id] = parseMechanic(id, head.files.read([path])[0]!).mechanic!
    }
    const plans: Record<string, PlanDoc> = { ...(from.plans ?? {}) }
    const planDir = from.config.plans?.folder
    if (planDir) {
      for (const { path } of changed) {
        if (!path.startsWith(`${planDir}/`) || !path.endsWith(".md")) continue
        if (!head.plans?.[path]) delete plans[path]
        else plans[path] = head.plans[path]!
      }
    }
    const values = new Map(from.values)
    for (const [name, v] of head.values) if (start.values.get(name)?.value !== v.value || !start.values.has(name)) values.set(name, v)
    for (const name of start.values.keys()) if (!head.values.has(name)) values.delete(name)
    const mechanics = mechsOf(Object.values(raw), from.config, head.found)
    // The change's own branch may be older than a switch, or than the day it was turned.
    for (const m of Object.values(mechanics)) {
      m.switches = m.switches.map(({ name }) => {
        const value = values.get(name)?.value
        return value === undefined ? { name } : { name, value }
      })
    }
    return { ...head, told: true, raw: Object.values(raw), mechanics, plans, values, problems: from.problems }
  }
}
