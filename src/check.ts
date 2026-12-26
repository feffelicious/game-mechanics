import { holds } from "./files.ts"
import type { Config, Found, Mechanic, Problem } from "./types.ts"

/** What the check reads, already loaded, so the rules below touch no disk and are easy to test. */
export type Loaded = {
  config: Config
  /** The folder the mechanics are in, for messages. */
  folder: string
  mechanics: Mechanic[]
  /** By the config's groups. */
  found: Record<string, Found[]>
  /** Each place in the config that finds nothing, what it should have found, and which of its patterns didn't match. */
  nothing: { file: string; what: string; by: "pattern" | "after" | "before" }[]
  /** Plan file name to its text. */
  plans: Record<string, string>
  roadmap?: string
  /** Whether a path from the repository's root exists. */
  exists: (path: string) => boolean
}

/** A plan's own status line is only looked for this near the top, where they used to be. */
const PLAN_HEAD_LINES = 12
const PLAN_STATUS = /^\s*(\*\*)?Status(\*\*)?:/

export const linksIn = (text: string): string[] =>
  [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!).filter((l) => !/^([a-z]+:|#)/i.test(l))

/** Resolve a link written in a file of `folder` to a path from the repository's root, without its anchor. */
export function resolveLink(folder: string, link: string): string {
  const parts = folder.split("/").filter((p) => p !== "")
  for (const p of link.split("#")[0]!.split("/")) {
    if (p === "..") parts.pop()
    else if (p !== "." && p !== "") parts.push(p)
  }
  return parts.join("/")
}

/** One way round through `depends_on`, as ids, or undefined when there is none. */
function cycleIn(mechanics: Mechanic[]): string[] | undefined {
  const byId = new Map(mechanics.map((m) => [m.id, m]))
  const done = new Set<string>()
  const walk = (id: string, path: string[]): string[] | undefined => {
    if (path.includes(id)) return [...path.slice(path.indexOf(id)), id]
    if (done.has(id)) return undefined
    for (const d of byId.get(id)?.depends_on ?? []) {
      const c = walk(d, [...path, id])
      if (c) return c
    }
    done.add(id)
    return undefined
  }
  for (const m of mechanics) {
    const c = walk(m.id, [])
    if (c) return c
  }
  return undefined
}

export function check(l: Loaded): Problem[] {
  const out: Problem[] = []
  const { config, mechanics } = l
  const fileOf = (m: Mechanic) => `${l.folder}/${m.id}.md`
  const byId = new Map(mechanics.map((m) => [m.id, m]))

  for (const m of mechanics) {
    const say = (words: string) => out.push({ file: fileOf(m), say: words })
    if (!(m.area in config.areas)) say(`is in the area "${m.area}"; the config has ${Object.keys(config.areas).join(", ")}.`)

    for (const d of m.depends_on) {
      const on = byId.get(d)
      if (!on) say(`depends on "${d}", which has no file.`)
      else if (on.state === "cut") say(`depends on "${d}", which is cut.`)
      else if (m.state === "live" && on.state !== "live") say(`is live but depends on "${d}", which is ${on.state}.`)
    }

    for (const c of m.code) if (!l.exists(c)) say(`names code that is not there: ${c}`)
    // Without `shared` a project hasn't sorted its code by mechanic, as while it is a prototype.
    if (l.config.shared !== undefined && m.code.length === 0 && ["live", "off", "building"].includes(m.state)) {
      say(`is ${m.state} but names no code.`)
    }
    for (const p of m.plans) if (!(p in l.plans)) say(`names a plan that is not there: ${p}`)
    for (const link of linksIn(m.body)) {
      if (!l.exists(resolveLink(l.folder, link))) say(`has a dead link: ${link}`)
    }

    for (const [group, names] of Object.entries(m.owns)) {
      if (!(group in config.owned)) {
        say(`owns "${group}", which the config does not know.`)
        continue
      }
      for (const n of names) {
        if (!l.found[group]?.some((f) => f.name === n)) say(`owns the ${config.owned[group]!.what} "${n}", which is not in the code.`)
      }
    }

    // The one fact about a state the code can prove: which way its switches stand.
    const values = Object.entries(m.owns).flatMap(([group, names]) =>
      (l.found[group] ?? []).filter((f) => names.includes(f.name) && (f.value === "true" || f.value === "false")),
    )
    const offNow = values.filter((f) => f.value === "false").map((f) => f.name)
    if (m.state === "live" && offNow.length > 0) say(`is live but ${offNow.join(", ")} is false.`)
    // One switch still off is enough: something being built is often switched on in parts.
    if (m.state !== "live" && values.length > 0 && offNow.length === 0) {
      say(`is ${m.state} but ${values.map((f) => f.name).join(", ")} is true.`)
    }
  }

  const configFile = `${l.folder}/config.json`
  for (const path of Object.values(config.shared ?? {}).flat()) {
    if (!l.exists(path)) out.push({ file: configFile, say: `names shared code that is not there: ${path}` })
    // The same path, or a folder on one side that holds the other's.
    for (const code of new Set(mechanics.flatMap((m) => m.code).filter((c) => holds([c], path) || holds([path], c)))) {
      const owners = mechanics.filter((m) => m.code.includes(code)).map((m) => m.id)
      out.push({ file: configFile, say: `calls ${path} shared, and ${code} is in the "code" of ${owners.join(" and ")}. Choose one.` })
    }
  }

  const cycle = cycleIn(mechanics)
  if (cycle) out.push({ file: l.folder, say: `mechanics depend on each other in a circle: ${cycle.join(" → ")}.` })

  for (const { file, what, by } of l.nothing) {
    const how = by === "pattern" ? " with the config's pattern" : `: the config's "${by}" matches nothing`
    out.push({ file, say: `no ${what} found${how}. Has it moved?` })
  }
  for (const [group, { what }] of Object.entries(config.owned)) {
    for (const f of l.found[group] ?? []) {
      const owners = mechanics.filter((m) => m.owns[group]?.includes(f.name))
      if (owners.length === 0) {
        out.push({ file: f.file, say: `the ${what} "${f.name}" belongs to no mechanic. Add it to "owns" in a file in ${l.folder}.` })
      } else if (owners.length > 1) {
        out.push({ file: f.file, say: `the ${what} "${f.name}" belongs to ${owners.map((m) => m.id).join(" and ")}. Choose one.` })
      }
    }
  }

  for (const [name, text] of Object.entries(l.plans)) {
    if (config.plans?.ignore?.includes(name)) continue
    const file = `${config.plans?.folder}/${name}`
    if (!mechanics.some((m) => m.plans.includes(name))) {
      out.push({ file, say: `belongs to no mechanic. Add it to "plans" in a file in ${l.folder}.` })
    }
    if (text.split("\n", PLAN_HEAD_LINES).some((line) => PLAN_STATUS.test(line))) {
      out.push({ file, say: `has a Status line. Its state is kept in its mechanic's file; link to that instead.` })
    }
  }

  if (config.roadmap !== undefined) {
    if (l.roadmap === undefined) {
      out.push({ file: config.roadmap, say: "is not there." })
    } else {
      const folder = config.roadmap.split("/").slice(0, -1).join("/")
      const links = linksIn(l.roadmap).map((x) => resolveLink(folder, x))
      for (const link of links) if (!l.exists(link)) out.push({ file: config.roadmap, say: `has a dead link: ${link}` })
      for (const m of mechanics) {
        if (["planned", "building", "off"].includes(m.state) && !links.includes(fileOf(m))) {
          out.push({ file: config.roadmap, say: `does not list ${m.id}, which is ${m.state}.` })
        }
        if (m.state === "cut" && links.includes(fileOf(m))) out.push({ file: config.roadmap, say: `lists ${m.id}, which is cut.` })
      }
    }
  }
  return out
}
