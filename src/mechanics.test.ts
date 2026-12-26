/** The example here is a small platformer on purpose: this package must not know which game it is used for. */
import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { inCommit, onDisk } from "./files.ts"
import { findIn, loadAndCheck } from "./load.ts"
import { parseMechanic } from "./parse.ts"
import type { Value } from "./overview/types.ts"
import { unowned, untouched } from "./since.ts"
import { NUMBER } from "./values.ts"

const FILES: Record<string, string> = {
  "docs/mechanics/config.json": JSON.stringify({
    title: "Hopper",
    areas: { moves: "Moves", foes: "Foes" },
    plans: { folder: "docs/plans", ignore: ["template.md"] },
    roadmap: "docs/mechanics/roadmap.md",
    game_code: "^src/",
    owned: {
      abilities: { what: "ability", from: [{ file: "src/player.gd", pattern: "^const ABILITY_(\\w+)" }] },
      flags: { what: "flag", from: [{ file: "src/flags.gd", pattern: "^var (\\w+) := (?<value>true|false)" }] },
    },
  }),
  "docs/mechanics/README.md": "Not a mechanic.",
  "docs/mechanics/roadmap.md": "1. [Wall climb](climb.md)\n2. [Ice](ice.md)\n",
  "docs/mechanics/jump.md":
    "---\nname: Jump\narea: moves\nstate: live\ncode: [src/player.gd]\nowns:\n  abilities: [JUMP]\n  flags: [double_jump]\n---\n\nYou can jump, twice.\n",
  "docs/mechanics/climb.md":
    "---\nname: Wall climb\narea: moves\nstate: off\nagreed: 2026-01-31\ndepends_on: [jump]\nplans: [1-climb.md]\ncode: [src]\nowns:\n  abilities: [CLIMB]\n  flags: [climbing]\n---\n\nHold on to walls. See [the plan](../plans/1-climb.md#why).\n",
  "docs/mechanics/ice.md": "---\nname: Ice\narea: moves\nstate: planned\n---\n\nFloors that slide.\n",
  "docs/plans/1-climb.md": "# Climb\n\nHow it works.\n",
  "docs/plans/template.md": "**Status:** fill this in\n",
  "src/player.gd": "const ABILITY_JUMP = 1\nconst ABILITY_CLIMB = 2\n",
  "src/flags.gd": "var double_jump := true\nvar climbing := false\n",
}

let root: string
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const change = (path: string, from: string, to: string) => {
  expect(FILES[path]).toContain(from)
  put(path, FILES[path]!.replace(from, to))
}
/** The config with these files under `shared`. */
const shared = (...paths: string[]) =>
  JSON.stringify({ ...JSON.parse(FILES["docs/mechanics/config.json"]!), shared: { "What every level needs": paths } })
/** Change the project's config. */
const configure = (alter: (config: any) => void) => {
  const config = JSON.parse(FILES["docs/mechanics/config.json"]!)
  alter(config)
  put("docs/mechanics/config.json", JSON.stringify(config))
}
const problems = () => loadAndCheck(onDisk(root), "docs/mechanics").problems.map((p) => `${p.file}: ${p.say}`)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mechanics-"))
  for (const [path, text] of Object.entries(FILES)) put(path, text)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe("a project whose files agree with its code", () => {
  it("has nothing to fix", () => {
    const { mechanics } = loadAndCheck(onDisk(root), "docs/mechanics")
    expect(problems()).toEqual([])
    expect(mechanics.map((m) => [m.id, m.state])).toEqual([
      ["climb", "off"],
      ["ice", "planned"],
      ["jump", "live"],
    ])
    expect(mechanics[0]).toMatchObject({ agreed: "2026-01-31", depends_on: ["jump"], owns: { abilities: ["CLIMB"], flags: ["climbing"] } })
  })

  it("needs only a title, areas and owned in its config", () => {
    put("docs/mechanics/config.json", JSON.stringify({ title: "Bare", areas: { moves: "Moves" }, owned: {} }))
    for (const f of ["jump", "climb", "roadmap"]) rmSync(join(root, `docs/mechanics/${f}.md`))
    expect(problems()).toEqual([])
  })

  it("asks for no code before the project has sorted it, as in a prototype", () => {
    change("docs/mechanics/jump.md", "code: [src/player.gd]\n", "")
    expect(problems()).toEqual([])
    put("docs/mechanics/config.json", shared())
    expect(problems()).toEqual(["docs/mechanics/jump.md: is live but names no code."])
  })
  it("finds the same names and values in code with Windows line endings", () => {
    const code = "const SPEED = 180\nconst SIZES = {\n  small: 1,\n}\nconst LAST = 2\n"
    const source = { file: "src/player.gd", pattern: "^const (\\w+) = (?<value>[^\\n]*[^\\n{]|{[\\s\\S]*?^}.*)$" }
    expect(findIn(code, source).map((f) => [f.name, f.value])).toEqual([
      ["SPEED", "180"],
      ["SIZES", "{\n  small: 1,\n}"],
      ["LAST", "2"],
    ])
    expect(findIn(code.replaceAll("\n", "\r\n"), source)).toEqual(findIn(code, source))
  })

  it("limits a pattern to one part of a file with after and before", () => {
    const code = [
      "enum Ability {",
      "  JUMP,",
      "  CLIMB,",
      "}",
      "",
      "enum Foe {",
      "  SLIME,",
      "  BAT,",
      "}",
      "",
    ].join("\n")
    const abilities = { file: "src/types.gd", after: "^enum Ability \\{", before: "^\\}", pattern: "^  (\\w+)," }
    const foes = { file: "src/types.gd", after: "^enum Foe \\{", pattern: "^  (\\w+)," }
    const headOnly = { file: "src/types.gd", before: "^enum Foe \\{", pattern: "^  (\\w+)," }
    const missingAfter = { file: "src/types.gd", after: "^enum Item \\{", before: "^\\}", pattern: "^  (\\w+)," }
    const missingBefore = { file: "src/types.gd", after: "^enum Ability \\{", before: "^end$", pattern: "^  (\\w+)," }

    expect(findIn(code, abilities).map((f) => f.name)).toEqual(["JUMP", "CLIMB"])
    expect(findIn(code.replaceAll("\n", "\r\n"), abilities).map((f) => f.name)).toEqual(["JUMP", "CLIMB"])
    expect(findIn(code, foes).map((f) => f.name)).toEqual(["SLIME", "BAT"])
    expect(findIn(code, headOnly).map((f) => f.name)).toEqual(["JUMP", "CLIMB"])
    expect(findIn(code, missingAfter)).toEqual([])
    expect(findIn(code, missingBefore)).toEqual([])

    const cfg = JSON.parse(FILES["docs/mechanics/config.json"]!)
    cfg.owned.abilities.from = [abilities]
    put("docs/mechanics/config.json", JSON.stringify(cfg))
    put("src/types.gd", code)
    expect(problems()).toEqual([])

    put("src/types.gd", code.replace("  CLIMB,\n", "  CLIMB,\n  DASH,\n"))
    expect(problems()).toEqual(['src/types.gd: the ability "DASH" belongs to no mechanic. Add it to "owns" in a file in docs/mechanics.'])
  })

  it("says which part is not there, also when another part of the file is", () => {
    put("src/types.gd", "enum Ability {\n  JUMP,\n  CLIMB,\n}\n\nenum Foe {\n  SLIME,\n}\n")
    const inEnum = (after: string, before = "^\\}") =>
      configure((c) => {
        const abilities = { file: "src/types.gd", after: "^enum Ability \\{", before: "^\\}", pattern: "^  (\\w+)," }
        c.owned.abilities.from = [abilities, { ...abilities, after, before }]
      })
    inEnum("^enum Foes \\{")
    expect(problems()).toEqual(['src/types.gd: no ability found: the config\'s "after" matches nothing. Has it moved?'])
    inEnum("^enum Foe \\{", "^end$")
    expect(problems()).toEqual(['src/types.gd: no ability found: the config\'s "before" matches nothing. Has it moved?'])
    inEnum("^enum Foe \\{")
    expect(problems()).toEqual(['src/types.gd: the ability "SLIME" belongs to no mechanic. Add it to "owns" in a file in docs/mechanics.'])
  })

  it("reads files with Windows line endings, and a list with a line for each thing", () => {
    const listed = FILES["docs/mechanics/jump.md"]!.replace("[src/player.gd]", "\n  - src/player.gd\n  - src/flags.gd")
    for (const text of [listed, listed.replaceAll("\n", "\r\n")]) {
      put("docs/mechanics/jump.md", text)
      expect(problems()).toEqual([])
      const jump = loadAndCheck(onDisk(root), "docs/mechanics").mechanics.find((m) => m.id === "jump")
      expect(jump).toMatchObject({ code: ["src/player.gd", "src/flags.gd"], owns: { abilities: ["JUMP"], flags: ["double_jump"] } })
    }
  })

  it("may have something being built with some of its switches on", () => {
    put(
      "docs/mechanics/climb.md",
      FILES["docs/mechanics/climb.md"]!.replace("state: off", "state: building").replace("[climbing]", "[climbing, ropes]"),
    )
    put("src/flags.gd", "var double_jump := true\nvar climbing := true\nvar ropes := false\n")
    expect(problems()).toEqual([])
  })

  it("may have a plan that begins with the word Status and is no status line", () => {
    put("docs/plans/1-climb.md", "# Climb\n\nStatus effects, such as sticky hands.\n")
    expect(problems()).toEqual([])
  })
})

describe("what the check catches", () => {
  const cases: [string, () => void, string][] = [
    [
      "new code nobody owns",
      () => put("src/player.gd", `${FILES["src/player.gd"]}const ABILITY_DASH = 3\n`),
      'src/player.gd: the ability "DASH" belongs to no mechanic',
    ],
    [
      "one thing with two owners",
      () => change("docs/mechanics/jump.md", "[JUMP]", "[JUMP, CLIMB]"),
      'the ability "CLIMB" belongs to climb and jump',
    ],
    [
      "owning what is gone",
      () => change("src/player.gd", "const ABILITY_JUMP = 1\n", ""),
      'docs/mechanics/jump.md: owns the ability "JUMP", which is not in the code',
    ],
    [
      "a group the config lacks",
      () => change("docs/mechanics/jump.md", "abilities:", "skills:"),
      'owns "skills", which the config does not know',
    ],
    ["a pattern that finds nothing", () => put("src/flags.gd", ""), "src/flags.gd: no flag found with the config's pattern"],
    [
      "a pattern that finds nothing in a file where another does",
      () => configure((c) => c.owned.abilities.from.push({ file: "src/player.gd", pattern: "^const SKILL_(\\w+)" })),
      "src/player.gd: no ability found with the config's pattern",
    ],
    [
      "a pattern for numbers that finds nothing",
      () => configure((c) => (c.numbers = [{ file: "src/player.gd", pattern: "^let (\\w+) = (?<value>\\d+)" }])),
      "src/player.gd: no number found with the config's pattern",
    ],
    [
      "numbers whose file is gone",
      () => configure((c) => (c.numbers = [{ file: "src/numbers.gd", pattern: "^const (\\w+) = (?<value>\\d+)" }])),
      "src/numbers.gd: no number found with the config's pattern",
    ],
    [
      "live with its switch off",
      () => change("src/flags.gd", "double_jump := true", "double_jump := false"),
      "docs/mechanics/jump.md: is live but double_jump is false",
    ],
    [
      "off with its switch on",
      () => change("src/flags.gd", "climbing := false", "climbing := true"),
      "docs/mechanics/climb.md: is off but climbing is true",
    ],
    [
      "being built with every switch on",
      () => {
        change("docs/mechanics/climb.md", "state: off", "state: building")
        change("src/flags.gd", "climbing := false", "climbing := true")
      },
      "docs/mechanics/climb.md: is building but climbing is true",
    ],
    [
      "shared code that moved",
      () => put("docs/mechanics/config.json", shared("src/level.gd")),
      "docs/mechanics/config.json: names shared code that is not there: src/level.gd",
    ],
    [
      "code that is shared and somebody's",
      () => put("docs/mechanics/config.json", shared("src/player.gd")),
      'calls src/player.gd shared, and src/player.gd is in the "code" of jump',
    ],
    [
      "shared code in somebody's folder",
      () => put("docs/mechanics/config.json", shared("src/flags.gd")),
      'calls src/flags.gd shared, and src is in the "code" of climb',
    ],
    [
      "somebody's code in a shared folder",
      () => {
        change("docs/mechanics/climb.md", "code: [src]", "code: [src/flags.gd]")
        put("docs/mechanics/config.json", shared("src"))
      },
      'calls src shared, and src/flags.gd is in the "code" of climb',
    ],
    [
      "live on top of something unbuilt",
      () => change("docs/mechanics/jump.md", "state: live", "state: live\ndepends_on: [ice]"),
      'is live but depends on "ice", which is planned',
    ],
    ["depending on nothing that exists", () => change("docs/mechanics/climb.md", "[jump]", "[hop]"), 'depends on "hop", which has no file'],
    [
      "depending on something cut",
      () => change("docs/mechanics/jump.md", "state: live", "state: cut"),
      'climb.md: depends on "jump", which is cut',
    ],
    [
      "a circle",
      () => change("docs/mechanics/jump.md", "state: live", "state: live\ndepends_on: [climb]"),
      "in a circle: climb → jump → climb",
    ],
    [
      "an unknown area",
      () => change("docs/mechanics/ice.md", "area: moves", "area: floors"),
      'is in the area "floors"; the config has moves, foes',
    ],
    [
      "code that moved",
      () => change("docs/mechanics/jump.md", "[src/player.gd]", "[src/hero.gd]"),
      "names code that is not there: src/hero.gd",
    ],
    [
      "a missing plan",
      () => change("docs/mechanics/climb.md", "[1-climb.md]", "[2-climb.md]"),
      "names a plan that is not there: 2-climb.md",
    ],
    ["a plan without a mechanic", () => put("docs/plans/2-swim.md", "# Swim\n"), "docs/plans/2-swim.md: belongs to no mechanic"],
    [
      "a plan that keeps its own status",
      () => put("docs/plans/1-climb.md", "# Climb\n\n**Status:** built\n"),
      "docs/plans/1-climb.md: has a Status line",
    ],
    [
      "a dead link",
      () => change("docs/mechanics/climb.md", "../plans/1-climb.md", "../plans/climb.md"),
      "has a dead link: ../plans/climb.md",
    ],
    [
      "unfinished and off the roadmap",
      () => change("docs/mechanics/roadmap.md", "2. [Ice](ice.md)\n", ""),
      "roadmap.md: does not list ice, which is planned",
    ],
    ["cut and on the roadmap", () => change("docs/mechanics/ice.md", "planned", "cut"), "roadmap.md: lists ice, which is cut"],
    [
      "a dead link on the roadmap",
      () => put("docs/mechanics/roadmap.md", `${FILES["docs/mechanics/roadmap.md"]}3. [Swim](swim.md)\n`),
      "roadmap.md: has a dead link: docs/mechanics/swim.md",
    ],
    ["no plans folder", () => rmSync(join(root, "docs/plans"), { recursive: true }), "docs/plans: is not there"],
    ["no roadmap", () => rmSync(join(root, "docs/mechanics/roadmap.md")), "roadmap.md: is not there"],
  ]
  it.each(cases)("%s", (_, spoil, words) => {
    spoil()
    expect(problems().join("\n")).toContain(words)
  })
})

describe("a header that can't be read", () => {
  const say = (text: string) => parseMechanic("x", text).problems.join("\n")
  const head = (lines: string) => `---\nname: X\narea: moves\n${lines}\n---\n\nWords.\n`

  it("says what is wrong", () => {
    expect(say(head("state: live"))).toBe("")
    expect(say("# Just words")).toContain("has no header")
    expect(say("---\nname: X\n---\n")).toContain('has no "area"')
    expect(say("---\nname: X\n---\n")).toContain("says nothing about what players get")
    expect(say(head("state: done"))).toContain('has the state "done"')
    expect(say(head("state: live\ndepends: [a]"))).toContain('unknown key "depends"')
    expect(say(head("state: live\nplans: a.md"))).toContain('"plans" must be a list')
    expect(say(head("state: live\n  - a.md"))).toContain('not "key: value": - a.md')
    expect(say("---\nname:\narea: moves\nstate: live\n---\nWords.")).toBe('has no "name".')
    expect(say(head("state: live\nstate: off"))).toContain('gives "state" twice')
    expect(say(head("state: live\nagreed: yesterday"))).toContain('"agreed" must be a date')
    expect(say(head("state: live\n  ops: [a]"))).toContain('outside "owns"')
  })
})

describe("the command", () => {
  const main = resolve(import.meta.dirname, "main.ts")
  it("lists the mechanics by area, and only the states asked for", () => {
    const out = execFileSync("node", [main, "--state", "off,planned"], { cwd: root, encoding: "utf8" })
    expect(out).toContain("Hopper: 3 mechanics")
    expect(out).toMatch(/Switched off\s+Wall climb\s+\(climb\)/)
    expect(out).not.toContain("(jump)")
  })
  it("exits 1 and names the file when something is wrong", () => {
    change("src/flags.gd", "climbing := false", "climbing := true")
    const run = spawnSync("node", [main], { cwd: root, encoding: "utf8" })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain("docs/mechanics/climb.md: is off but climbing is true.")
  })
})

describe("the note for a change that leaves every mechanic alone", () => {
  const { config, mechanics } = {
    config: { title: "Hopper", areas: {}, owned: {}, game_code: "^src/(?!.*test)" },
    mechanics: ["jump", "climb"].map((id) => ({
      id,
      name: id,
      area: "moves",
      state: "live" as const,
      depends_on: [],
      plans: [],
      code: id === "jump" ? ["src/player.gd"] : ["src/walls", "src/ropes"],
      owns: {},
      body: "",
    })),
  }
  const note = (...changed: string[]) => untouched(config, "docs/mechanics", mechanics, changed)

  it("names the mechanics whose code changed, the one with most of its code changed first", () => {
    expect(note("src/player.gd", "src/walls/a.gd", "src/walls/b.gd")).toContain(
      "3 files of game code change, and nothing in docs/mechanics.\nClosest: jump, climb.",
    )
  })
  it("still speaks up for game code no mechanic names", () => {
    expect(note("src/numbers.gd")).toMatch(/^Note: 1 file of game code changes.*\nIf players/)
  })
  it("says nothing when a mechanic changed, or no game code did", () => {
    expect(note("src/player.gd", "docs/mechanics/jump.md")).toBeUndefined()
    expect(note("README.md", "src/player_test.gd")).toBeUndefined()
    expect(untouched({ ...config, game_code: undefined }, "docs/mechanics", mechanics, ["src/player.gd"])).toBeUndefined()
  })

  describe("in a project that says where its numbers are, or what no file can tell", () => {
    const pointed = {
      ...config,
      numbers: [{ file: "src/numbers.gd", pattern: "^const (\\w+) = (?<value>.+)$" }],
      unknowable: [{ say: "How a jump feels.", paths: ["src/feel"] }],
    }
    const number = (name: string, was?: string, is?: string): Value => ({
      name,
      what: NUMBER,
      how: was === undefined ? "new" : is === undefined ? "gone" : "changed",
      ...(was !== undefined ? { was } : {}),
      ...(is !== undefined ? { is } : {}),
    })
    const about = (changed: string[], ...values: Value[]) => untouched(pointed, "docs/mechanics", mechanics, changed, () => values)

    it("names the numbers and what can't be known, and the closest mechanics", () => {
      const long = "[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]"
      const values = [number("JUMP", "3", "4"), number("DASH", undefined, "2"), number("SWIM", "1"), number("ICE", long, `${long} `)]
      expect(about(["src/numbers.gd", "src/player.gd", "src/feel/air.gd"], ...values)).toBe(
        [
          "Note: the check can't judge these, and nothing in docs/mechanics changes with them:",
          "  JUMP: 3 → 4",
          "  DASH: new, 2",
          "  SWIM: gone",
          "  ICE: changed",
          "  How a jump feels.",
          "Closest: jump.",
          "If players would notice a difference, update the mechanic's file. If not, there is nothing to do.",
        ].join("\n"),
      )
      expect(about(["src/numbers.gd"], ...Array.from({ length: 11 }, (_, i) => number(`N${i}`, "1", "2")))).toContain(
        "  N7: 1 → 2\n  and 3 more numbers\n",
      )
    })
    it("says nothing of any other change to the code, or of a switch, which the check does judge", () => {
      expect(about(["src/player.gd", "src/walls/a.gd"])).toBeUndefined()
      expect(about(["src/numbers.gd"])).toBeUndefined()
      expect(about(["src/numbers.gd"], { name: "climbing", what: "flag", how: "changed", was: "false", is: "true" })).toBeUndefined()
      expect(about(["src/feel/air_test.gd"])).toBeUndefined()
      expect(about(["src/numbers.gd", "docs/mechanics/jump.md"], number("JUMP", "3", "4"))).toBeUndefined()
    })
    it("reads the numbers only when their file changed", () => {
      const read = () => {
        throw new Error("read")
      }
      expect(untouched(pointed, "docs/mechanics", mechanics, ["src/player.gd"], read)).toBeUndefined()
      expect(() => untouched(pointed, "docs/mechanics", mechanics, ["src/numbers.gd"], read)).toThrow("read")
    })
  })
})

describe("the note for game code nobody owns", () => {
  const mechanics = [
    {
      id: "jump",
      name: "Jump",
      area: "moves",
      state: "live" as const,
      depends_on: [],
      plans: [],
      code: ["src/player.gd", "src/legs"],
      owns: {},
      body: "",
    },
  ]
  const config = {
    title: "Hopper",
    areas: {},
    owned: {},
    game_code: "^src/(?!.*test)",
    shared: { "What every level needs": ["src/main.gd", "src/level"] },
  }
  const note = (...files: string[]) => unowned(config, "docs/mechanics", mechanics, files)

  it("lists what is neither a mechanic's nor shared, and no more than ten", () => {
    expect(note("src/player.gd", "src/legs/a.gd", "src/main.gd", "src/level/b.gd", "src/dash_test.gd", "README.md")).toBeUndefined()
    expect(note("src/player.gd", "src/dash.gd", "src/legs.gd")).toContain(
      "2 files of game code belong to no mechanic:\n  src/dash.gd\n  src/legs.gd\nAdd each",
    )
    expect(note(...Array.from({ length: 12 }, (_, i) => `src/new${i}.gd`))).toContain("  src/new9.gd\n  and 2 more\n")
  })
  it("says nothing before the project has sorted its code", () => {
    expect(unowned({ ...config, shared: undefined }, "docs/mechanics", mechanics, ["src/dash.gd"])).toBeUndefined()
  })
})

/** This package as npm installs it, among a project's node_modules, with the hook copied as the README says. */
function install() {
  const here = resolve(import.meta.dirname, "..")
  for (const part of ["package.json", "bin", "src"])
    cpSync(join(here, part), join(root, "node_modules/game-mechanics", part), { recursive: true })
  cpSync(join(here, "hooks"), join(root, ".githooks"), { recursive: true })
  put(".gitignore", "node_modules/\n")
}
const TOOL = "node_modules/game-mechanics/bin/mechanics.js"

describe("the installed package", () => {
  beforeEach(install)
  const run = (...a: string[]) => spawnSync("node", [TOOL, ...a], { cwd: root, encoding: "utf8" })

  it("checks, with nothing said about Node's experiments", () => {
    expect(run("--state", "planned")).toMatchObject({ status: 0, stderr: "" })
    expect(run().stdout).toContain("Hopper: 3 mechanics")
    change("src/flags.gd", "climbing := false", "climbing := true")
    expect(run("--quiet")).toMatchObject({ status: 1 })
  })
  it("says what is missing where nothing is set up, and what is wrong with a config", () => {
    put("docs/mechanics/config.json", "{ nope")
    expect(run().stderr).toMatch(/^docs\/mechanics\/config\.json can't be read: .+\n$/)
    rmSync(join(root, "docs/mechanics"), { recursive: true })
    execFileSync("git", ["init", "-q"], { cwd: root })
    for (const { status, stderr } of [run(), run("map", "--offline", "--no-open")]) {
      expect(status).toBe(1)
      expect(stderr).toMatch(/^There is no docs\/mechanics\/config\.json .+\n$/)
    }
  })
  it("draws the branch in use while the main branch has no mechanics", () => {
    const git = (...a: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], {
        cwd: root,
        stdio: "pipe",
      })
    git("init", "-q", "-b", "main")
    git("commit", "-q", "--allow-empty", "-m", "before")
    git("update-ref", "refs/remotes/origin/main", "HEAD")
    git("checkout", "-q", "-b", "mechanics")
    git("add", "-A")
    git("commit", "-qm", "x")
    const { status, stderr } = run("map", "--offline", "--no-open", "--out", "map.html")
    expect(status).toBe(0)
    expect(stderr).toContain("main has no mechanics yet, so this shows mechanics.\n")
    expect(readFileSync(join(root, "map.html"), "utf8")).toContain("<title>Hopper: mechanics</title>")
  })
  it("draws the map", () => {
    const git = (...a: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], {
        cwd: root,
        stdio: "pipe",
      })
    git("init", "-q", "-b", "main")
    git("add", "-A")
    git("commit", "-qm", "x")
    const { status, stderr } = run("map", "--offline", "--no-open", "--out", "map.html")
    expect([status, stderr]).toEqual([0, "Hopper: 3 mechanics, 0 open changes. It may be out of date: it was made offline.\n"])
    expect(readFileSync(join(root, "map.html"), "utf8")).toContain("<title>Hopper: mechanics</title>")
  })
})

describe("the git hook, on a real push", () => {
  let remote: string
  // The machine's own git settings, and the variables git sets while it runs a hook, must not reach these repositories.
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  }
  const run = (command: string, ...a: string[]) => spawnSync(command, a, { cwd: root, encoding: "utf8", env })
  const commit = () => {
    run("git", "add", "-A")
    run("git", "commit", "-qm", "x")
  }

  beforeEach(() => {
    remote = mkdtempSync(join(tmpdir(), "mechanics-remote-"))
    install()
    run("git", "init", "-q", "-b", "main")
    run("git", "init", "-q", "--bare", remote)
    run("git", "remote", "add", "origin", remote)
    commit()
    expect(run("node", ".githooks/install.mjs").status).toBe(0)
    expect(run("git", "push", "-q", "origin", "main").stderr).toBe("")
    run("git", "checkout", "-qb", "change")
  })
  afterEach(() => rmSync(remote, { recursive: true, force: true }))

  it("stops a push that contradicts the code, and lets it through once fixed", () => {
    change("src/flags.gd", "climbing := false", "climbing := true")
    commit()
    const stopped = run("git", "push", "origin", "change")
    expect(stopped.status).not.toBe(0)
    expect(stopped.stderr).toContain("docs/mechanics/climb.md: is off but climbing is true.")
    expect(run("git", "ls-remote", "origin", "change").stdout).toBe("")

    // A fix that is not committed is not in the push either.
    change("docs/mechanics/climb.md", "state: off", "state: live")
    expect(problems()).toEqual([])
    expect(run("git", "push", "origin", "change").status).not.toBe(0)
    expect(run("git", "ls-remote", "origin", "change").stdout).toBe("")
    commit()
    expect(run("git", "push", "origin", "change").status).toBe(0)
  })

  it("stops a branch only for what it adds, and tells what was wrong before it", () => {
    put("docs/plans/2-swim.md", "# Swim\n")
    commit()
    // As a merge on GitHub does it: no hook runs there.
    run("git", "push", "--no-verify", "origin", "change:main")
    run("git", "checkout", "-qb", "later")
    put("README.md", "Hop.\n")
    commit()
    const pushed = run("git", "push", "origin", "later")
    expect(pushed.status).toBe(0)
    expect(pushed.stderr).toContain(
      "Note: 1 to fix in docs/mechanics from before this branch. Nothing here stops for it:\n  docs/plans/2-swim.md: belongs to no mechanic.",
    )
    expect(pushed.stderr).not.toContain("to fix:")

    change("src/flags.gd", "climbing := false", "climbing := true")
    commit()
    const stopped = run("git", "push", "origin", "later")
    expect(stopped.status).not.toBe(0)
    expect(stopped.stderr).toContain("docs/mechanics: 1 to fix:\n  docs/mechanics/climb.md: is off but climbing is true.\n")
    // On its own, the command is still about everything.
    expect(run("node", TOOL, "--quiet").stderr).toContain("docs/mechanics: 2 to fix:")
  })

  it("stops a mistake that the main branch has made as well since the branch began", () => {
    put("docs/plans/2-swim.md", "# Swim\n")
    commit()
    run("git", "push", "--no-verify", "origin", "change:main")
    run("git", "checkout", "-qb", "beside", "change~1")
    put("docs/plans/2-swim.md", "# Swimming\n")
    commit()
    const stopped = run("git", "push", "origin", "beside")
    expect(stopped.status).not.toBe(0)
    expect(stopped.stderr).toContain("docs/mechanics: 1 to fix:\n  docs/plans/2-swim.md: belongs to no mechanic.")
  })

  it("stops for everything on a first push, when there is nothing yet to compare with", () => {
    run("git", "push", "-q", "origin", ":main")
    run("git", "update-ref", "-d", "refs/remotes/origin/main")
    change("src/flags.gd", "climbing := false", "climbing := true")
    commit()
    const stopped = run("git", "push", "origin", "change:main")
    expect(stopped.status).not.toBe(0)
    expect(stopped.stderr).toContain("docs/mechanics: 1 to fix:")
    expect(run("git", "ls-remote", "origin", "main").stdout).toBe("")
  })

  it("names the numbers a push changes, where the config says where they are", () => {
    const numbers = [{ file: "src/player.gd", pattern: "^const (\\w+) = (?<value>.+)$" }]
    put("docs/mechanics/config.json", JSON.stringify({ ...JSON.parse(FILES["docs/mechanics/config.json"]!), numbers }))
    commit()
    run("git", "push", "--no-verify", "origin", "change:main")
    put("src/player.gd", `${FILES["src/player.gd"]}# faster\n`)
    commit()
    expect(run("git", "push", "origin", "change").stderr).not.toContain("Note:")
    change("src/player.gd", "ABILITY_JUMP = 1", "ABILITY_JUMP = 5")
    commit()
    const pushed = run("git", "push", "origin", "change")
    expect(pushed.status).toBe(0)
    expect(pushed.stderr).toContain("changes with them:\n  ABILITY_JUMP: 1 → 5\nClosest: climb, jump.\n")
  })

  it("lets a push through whatever is unfinished beside it", () => {
    put("README.md", "Hop.\n")
    commit()
    change("src/flags.gd", "climbing := false", "climbing := true")
    put("docs/plans/2-swim.md", "# Swim\n")
    expect(problems()).toHaveLength(2)
    expect(run("git", "push", "origin", "change").stderr).not.toContain("to fix")
    expect(run("git", "ls-remote", "origin", "change").stdout).not.toBe("")
  })

  it("points out a new file nobody owns, on the branch that adds it", () => {
    change("docs/mechanics/climb.md", "code: [src]", "code: [src/player.gd]")
    put("docs/mechanics/config.json", shared("src/flags.gd"))
    put("src/old.gd", "")
    commit()
    run("git", "push", "--no-verify", "origin", "change:main")
    put("src/dash.gd", "")
    commit()
    const pushed = run("git", "push", "origin", "change")
    expect(pushed.status).toBe(0)
    expect(pushed.stderr).toContain("1 file of game code belongs to no mechanic:")
    expect(pushed.stderr).toContain("  src/dash.gd")
    expect(pushed.stderr).not.toContain("src/old.gd")
    // Without a branch to compare with, every one of them, also what git has not been told of yet.
    put("src/newer.gd", "")
    expect(run("node", TOOL).stdout).toContain("3 files of game code belong to no mechanic:")
  })

  it("lets a push through with a note when no mechanic changed", () => {
    put("src/player.gd", `${FILES["src/player.gd"]}# faster\n`)
    commit()
    const pushed = run("git", "push", "origin", "change")
    expect(pushed.status).toBe(0)
    expect(pushed.stderr).toContain("Closest: climb, jump.")
  })

  it("checks what is pushed and not what is checked out", () => {
    change("src/flags.gd", "climbing := false", "climbing := true")
    commit()
    expect(run("git", "push", "origin", "main:elsewhere").status).toBe(0)
    run("git", "checkout", "-q", "main")
    expect(run("git", "push", "origin", "change").status).not.toBe(0)
  })

  it("checks a push from a worktree too, which has nothing installed of its own", () => {
    const tree = mkdtempSync(join(tmpdir(), "mechanics-tree-"))
    const there = (...a: string[]) => spawnSync("git", a, { cwd: tree, encoding: "utf8", env })
    try {
      expect(run("git", "worktree", "add", "-q", "-b", "other", tree).status).toBe(0)
      const flags = join(tree, "src/flags.gd")
      writeFileSync(flags, readFileSync(flags, "utf8").replace("climbing := false", "climbing := true"))
      there("commit", "-qam", "x")
      const stopped = there("push", "origin", "other")
      expect(stopped.status).not.toBe(0)
      expect(stopped.stderr).toContain("docs/mechanics/climb.md: is off but climbing is true.")
    } finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })

  it("never stops a push because the tool is not installed", () => {
    change("src/flags.gd", "climbing := false", "climbing := true")
    commit()
    rmSync(join(root, "node_modules"), { recursive: true })
    const pushed = run("git", "push", "origin", "change")
    expect(pushed.status).toBe(0)
    expect(pushed.stderr).toContain("mechanics: not checked, run npm install first.")
  })

  it("has nothing to say of a tag, a deleted branch or a branch without mechanics", () => {
    run("git", "push", "-q", "origin", "main:elsewhere")
    expect(run("git", "push", "origin", ":elsewhere").status).toBe(0)
    rmSync(join(root, "docs/mechanics"), { recursive: true })
    commit()
    expect(run("git", "push", "origin", "change").status).toBe(0)
    put("docs/mechanics/config.json", FILES["docs/mechanics/config.json"]!)
    commit()
    run("git", "tag", "v1")
    expect(run("git", "push", "origin", "v1").status).toBe(0)
    expect(run("git", "push", "origin", "change").status).not.toBe(0)
  })

  it("reads a commit as it reads the disk, from a folder inside the repository too", () => {
    put("inner/docs/ä b.md", "Å\n")
    commit()
    const commitFiles = inCommit(join(root, "inner"), "HEAD")
    expect(commitFiles.all()).toEqual(["docs/ä b.md"])
    expect(commitFiles.list("docs")).toEqual(onDisk(join(root, "inner")).list("docs"))
    expect(commitFiles.read(["docs/ä b.md", "docs/ä b.md"])).toEqual(["Å\n", "Å\n"])
    expect([commitFiles.exists("docs"), commitFiles.exists("docs/"), commitFiles.exists("doc")]).toEqual([true, true, false])
    expect(() => commitFiles.read(["docs/c.md"])).toThrow("docs/c.md is not a file in HEAD")
  })

  it("never replaces hooks that are already there", () => {
    run("git", "config", "core.hooksPath", "my-hooks")
    expect(run("node", ".githooks/install.mjs").stdout).toContain("left as they are (my-hooks)")
    expect(run("git", "config", "core.hooksPath").stdout.trim()).toBe("my-hooks")
    run("git", "config", "--unset", "core.hooksPath")
    put(".git/hooks/pre-push", "#!/bin/sh\n")
    expect(run("node", ".githooks/install.mjs").stdout).toContain("left as they are (pre-push)")
    expect(run("git", "config", "core.hooksPath").stdout).toBe("")
  })
})
