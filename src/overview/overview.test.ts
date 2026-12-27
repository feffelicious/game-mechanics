import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import vm from "node:vm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { leadLinks, noticeOf, planOf, roadmapOf, saysOf, sectionsOf } from "./describe.ts"
import { hopper, type Hopper } from "./hopper.fixture.ts"
import { html, script } from "./html.ts"
import type { Pull } from "./repo.ts"
import type { Change, Overview } from "./types.ts"

let game: Hopper
let P: Overview
const change = (n: number): Change => P.changes.find((c) => c.number === n)!

beforeAll(() => {
  game = hopper()
  P = game.ask()
}, 60_000)
afterAll(() => game.end())

describe("the game as it is", () => {
  it("has every mechanic with its words, links, gaps and switches", () => {
    expect(Object.keys(P.mechanics)).toHaveLength(9)
    expect(P.mechanics["climb"]).toEqual({
      name: "Wall climb",
      area: "moves",
      state: "off",
      agreed: "2026-01-31",
      needs: ["jump"],
      text: ["Hold on to walls."],
      points: [],
      design: [["climbing", "docs/design.md#climb"]],
      sections: [{ title: "What is left", text: [], points: ["Try it with a controller. See [the plan](docs/plans/1-climb.md)."] }],
      plans: ["docs/plans/1-climb.md"],
      code: ["src/climb.gd"],
      switches: [{ name: "climbing", value: "false" }],
    })
    expect(P.problems).toEqual([])
    expect(P.owned).toEqual(["ability", "flag"])
    expect(P.main).toEqual({ name: "main", commit: game.commits[3]!.slice(0, 8), at: "2026-02-09T18:00:00Z" })
  })

  it("counts the code that is shared, and the code that belongs to nobody", () => {
    // flags.gd holds everybody's switches and nobody has claimed it.
    expect(P.code).toEqual({ files: 6, shared: 1, unowned: 1 })
  })

  it("reads the roadmap in its order, with a row for each mechanic an entry names", () => {
    expect(P.roadmap).toEqual([
      { number: 1, title: "Play it", note: "With a friend who has never seen it." },
      { number: 2, id: "climb", note: "For everyone." },
      { number: 3, id: "ice", note: "Ideas without a plan." },
      { number: 3, id: "ghost", note: "" },
    ])
    expect(P.todo).toEqual([{ title: "Not mechanics, but still to do", text: [], points: ["A name for [the cat](docs/design.md)."] }])
  })
})

describe("an open change", () => {
  it("tells what its author states from what the code shows", () => {
    const { compared: D, ...c } = change(14)
    expect(c).toMatchObject({ on: [], notice: "now", breaks: [], conflicts: [], behind: 0 })
    expect(c.says).toEqual({
      title: "What changes for players",
      text: ["A dash that goes through foes, and a faster run."],
      points: ["A sound for it."],
    })
    expect(D.stated.map(({ id, how, was, edited, before }) => ({ id, how, was, edited, before }))).toEqual([
      { id: "climb", how: "state", was: "off", edited: [], before: undefined },
      { id: "spikes", how: "words", was: undefined, edited: ["text"], before: ["Some foes can’t be landed on."] },
      { id: "dash", how: "added", was: undefined, edited: undefined, before: undefined },
    ])
    expect(D.values).toEqual([
      { name: "climbing", what: "flag", how: "changed", was: "false", is: "true" },
      { name: "RUN_SPEED", what: "game number", how: "changed", was: "180", is: "220" },
      { name: "DASH", what: "ability", how: "new" },
    ])
    // Each side holds only what isn't as it is now, and there is no dash now either.
    expect(D.before).toEqual({})
    expect(D.after["climb"]).toMatchObject({ state: "live", switches: [{ name: "climbing", value: "true" }] })
  })

  it("splits the lines of a file between those who share it", () => {
    const D = change(14).compared
    expect(D.lines).toBe(5)
    expect(D.size["jump"]).toEqual({ lines: 3, share: 1, files: 1, top: "src/player.gd", topOthers: 2, split: "all" })
    expect(D.loose).toEqual([{ path: "src/flags.gd", lines: 2, shared: false }])
    // Jump: 1 of 5 lines. Ice relies on running, which changed; nothing touches platforms, which rely on jumping.
    expect(D.mark).toEqual({
      jump: "big",
      run: "big",
      dash: "big",
      climb: "big",
      spikes: "small",
      stomp: "may",
      platforms: "may",
      ice: "may",
      ghost: "may",
    })
    expect(D.still).toEqual(["jump", "run"])
    expect(D.unknowable).toEqual([{ say: "How a jump feels.", files: 1 }])
  })

  it("is compared with the change it builds on, and not blamed for it", () => {
    const { on, notice, draft, compared: D } = change(15)
    expect({ on, notice, draft }).toEqual({ on: [14], notice: "unsaid", draft: true })
    expect(D.stated).toEqual([])
    expect(Object.keys(D.size).sort()).toEqual(["spikes", "stomp"])
    expect(D.before["dash"]).toMatchObject({ name: "Dash" })
    expect(D.loose).toEqual([
      { path: "src/engine.gd", lines: 1, shared: true },
      { path: "src/lost.gd", lines: 1, shared: false, file: "new" },
    ])
  })

  it("that conflicts with the game shows only what its author changed", () => {
    const c = change(16)
    expect(c).toMatchObject({ apart: true, conflicts: ["src/level.gd"], behind: 1, notice: "later" })
    expect(c.compared.stated).toEqual([{ id: "ice", how: "state", was: "idea", edited: [] }])
    // Its branch is older than the words about being carried: it doesn't take them away.
    expect(c.compared.after["platforms"]).toBeUndefined()
    expect(c.compared.still).toEqual(["platforms"])
  })

  it("that conflicts keeps a switch as the game has it now, unless its author turned it", () => {
    // Here the dash is already in, and climbing is on with it. The falling platforms began when it was off.
    const now = game.pulls[0]!.head
    const [c] = game.ask({ now, pulls: [game.pulls[2]!] }).changes
    expect(c).toMatchObject({ apart: true, conflicts: ["src/level.gd"] })
    expect(c!.compared.before).toEqual({})
    expect(Object.keys(c!.compared.after)).toEqual(["ice"])
    expect(c!.compared.values).toEqual([])
    // The other way round: the dash turns climbing on, and conflicts with the glide.
    const [dash] = game.ask({ now: game.pulls[3]!.head, pulls: [game.pulls[0]!] }).changes
    expect(dash).toMatchObject({ apart: true, conflicts: ["src/player.gd"] })
    expect(dash!.compared.after["climb"]).toMatchObject({ state: "live", switches: [{ name: "climbing", value: "true" }] })
  })

  it("says what the check would find, and which others it can't go in with", () => {
    const c = change(17)
    expect(c.breaks).toEqual([expect.stringMatching(/^`src\/player\.gd`: .*"GLIDE" belongs to no mechanic/)])
    expect(c.notice).toBe("later")
    expect(c.against.map((a) => a.number).sort()).toEqual([14, 15])
    expect(change(14).against).toEqual([{ number: 17, files: ["src/player.gd"] }])
  })

  it("from the same commit as another, or aimed at each other's branch, builds on one at most", () => {
    const [dash, , , glide] = game.pulls as [Pull, Pull, Pull, Pull]
    const { changes } = game.ask({ pulls: [dash, { ...dash, number: 19 }] })
    expect(changes.map((c) => [c.number, c.on, c.compared.lines])).toEqual([
      [19, [14], 0],
      [14, [], 5],
    ])
    const circle = game.ask({
      pulls: [
        { ...dash, baseRef: glide.headRef },
        { ...glide, baseRef: dash.headRef },
      ],
    })
    expect(circle.changes.map((c) => c.number)).toEqual([17, 14])
  })

  it("that couldn't be fetched is named, and the rest are there", () => {
    const { changes, changesMissing } = game.ask({ pulls: [game.pulls[0]!, { ...game.pulls[1]!, head: "0".repeat(40) }] })
    expect(changes.map((c) => c.number)).toEqual([14])
    expect(changesMissing).toBe("Not fetched, and so not here: #15.")
  })

  it("that edits only a plan touches no mechanic, and carries a plan diff", () => {
    const c = change(18)
    expect(c).toMatchObject({ notice: "none", compared: { plans: ["climb"], mark: {}, files: 0 } })
    expect(c.compared.planDiffs?.["docs/plans/1-climb.md"]).toMatchObject({
      before: { title: "Climb" },
      after: { title: "Climb" },
    })
    expect(P.plans?.["docs/plans/1-climb.md"]).toMatchObject({ title: "Climb" })
  })
})

describe("what went in", () => {
  it("is everything since the last look", () => {
    const { since, steps } = game.ask({ last: game.commits[2]! })
    expect(since).toMatchObject({ looked: true, count: 1, id: game.commits[2]!.slice(0, 8) })
    expect(since!.compared.stated).toEqual([{ id: "platforms", how: "words", edited: ["text"], before: ["Some ground moves."] }])
    expect(steps.map((s) => [s.number, s.title])).toEqual([[13, "Platforms that carry you"]])
  })

  it("is the last week's without a last look, and read from the code where there were no files", () => {
    const { since, steps } = P
    expect(since).toMatchObject({ looked: false, count: 2, at: "2026-01-20T18:00:00Z" })
    expect(since!.compared.told).toBe(false)
    expect(since!.compared.stated).toEqual([])
    expect(steps.map((s) => s.number)).toEqual([13, 12])
  })

  it("finds a mechanic that had no code before, and a switch that was turned", () => {
    const at = (last: string, now = game.commits[3]!) => game.ask({ last, now, pulls: [] }).since!.compared
    expect(at(game.commits[0]!).appeared).toEqual(["climb"])
    expect(at(game.commits[0]!).flipped).toEqual({})
    const on = game.ask({ last: game.commits[1]!, now: game.pulls[0]!.head, pulls: [] }).since!.compared
    expect(on.flipped).toEqual({ climb: "on" })
  })

  it("needs the mechanics to be on the main branch", () => {
    expect(() => game.ask({ now: game.commits[0]!, pulls: [] })).toThrow("There is no docs/mechanics/config.json on main.")
  })

  it("deduplicates step snapshots in pool and handles unchanged commits", () => {
    const git = (...a: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], {
        cwd: game.root,
        encoding: "utf8",
        stdio: "pipe",
      }).trim()
    const was = git("rev-parse", "HEAD")
    try {
      git("commit", "-q", "--allow-empty", "-m", "Empty note commit")
      const mid = git("rev-parse", "HEAD")
      git("commit", "-q", "--allow-empty", "-m", "Another empty commit")
      const tip = git("rev-parse", "HEAD")
      writeFileSync(join(game.root, "README.md"), "Updated readme\n")
      git("add", "README.md")
      git("commit", "-q", "-m", "Docs tweak")
      const docsTip = git("rev-parse", "HEAD")
      const data = game.ask({ last: game.commits[2]!, now: docsTip, pulls: [] })
      expect(data.steps.length).toBeGreaterThanOrEqual(4)
      expect(data.pool?.length ?? 0).toBeLessThanOrEqual(1)
      // Earlier step referencing a changed mechanic uses numeric pool indices.
      const carries = data.steps.find((s) => s.number === 13)!
      expect(Object.values(carries.compared.before).every((v) => v === null || typeof v === "number")).toBe(true)
      expect(mid).not.toBe(tip)
    } finally {
      git("reset", "-q", "--hard", was)
      rmSync(join(game.root, "README.md"), { force: true })
    }
  })
})

describe("reading what people wrote", () => {
  it("keeps lists, wrapped lines and headings apart, and leaves out comments and code", () => {
    expect(sectionsOf("One\ntwo.\n\n- a\n  b\n- c\n\n<!-- no -->\n## Next ##\n\n1. d\n\n```\n# not a heading\n```\n")).toEqual([
      { level: 0, title: "", text: ["One two."], points: ["a b", "c"] },
      { level: 2, title: "Next", text: [], points: ["d"] },
    ])
  })
  it("leads links to a mechanic, a file or outside", () => {
    expect(leadLinks("[a](ice.md) [b](../plans/x.md#y) [c](https://x.y) [d](gone.md)", "docs/mechanics", new Set(["ice"]))).toBe(
      "[a](#ice) [b](docs/plans/x.md#y) [c](https://x.y) [d](docs/mechanics/gone.md)",
    )
  })
  it("reads a roadmap entry of several lines, assigns monotonic numbers to all-1. lists, and preserves multi-part numbered lists", () => {
    const { rows, todo } = roadmapOf("1. [Ice](ice.md)\n   on every\n   level.\n", "docs/mechanics", new Set(["ice"]))
    expect(rows).toEqual([{ number: 1, id: "ice", note: "On every level." }])
    expect(todo).toEqual([])

    const multiPart = [
      "# Roadmap",
      "",
      "## Now",
      "1. **Play it.**",
      "1. [Wall climb](climb.md)",
      "1. [Ice](ice.md)",
      "",
      "## Later",
      "",
      "1. [Ghost](ghost.md)",
      "2. Keep notes short.",
      "",
      "Not mechanics:",
      "- A name for the cat.",
    ].join("\n")
    const parsed = roadmapOf(multiPart, "docs/mechanics", new Set(["climb", "ice", "ghost"]))
    expect(parsed.rows.map((r) => [r.list ?? 0, r.number, r.id ?? r.title])).toEqual([
      [0, 1, "Play it"],
      [0, 2, "climb"],
      [0, 3, "ice"],
      [1, 1, "ghost"],
      [1, 2, "Keep notes short"],
    ])
    expect(parsed.todo).toEqual([{ title: "Not mechanics", text: [], points: ["A name for the cat."] }])
  })
  it("preserves code blocks, tables, numbered steps, nested items, and checkboxes in plans", () => {
    const md = [
      "# Climb plan",
      "",
      "1. First step",
      "   - Nested bullet",
      "2. [ ] Todo step",
      "3. [x] Done step",
      "",
      "## Numbers",
      "",
      "| Stat | Value |",
      "|---|---|",
      "| Grip | 3 |",
      "",
      "```gdscript",
      "const GRIP = 3",
      "```",
    ].join("\n")
    const doc = planOf("docs/plans/1-climb.md", md, "docs/mechanics", new Set(["climb"]))
    expect(doc.title).toBe("Climb plan")
    expect(doc.blocks).toEqual([
      { k: "li", text: "First step", depth: 0, num: "1." },
      { k: "li", text: "Nested bullet", depth: 1 },
      { k: "li", text: "Todo step", depth: 0, num: "2.", checked: false },
      { k: "li", text: "Done step", depth: 0, num: "3.", checked: true },
    ])
    expect(doc.sections).toEqual([
      {
        title: "Numbers",
        blocks: [
          { k: "pre", table: true, text: "| Stat | Value |\n|---|---|\n| Grip | 3 |" },
          { k: "pre", lang: "gdscript", text: "const GRIP = 3" },
        ],
      },
    ])
  })
  it("detects table-only and code-only plan edits and pools step plan snapshots", () => {
    const git = (...a: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], {
        cwd: game.root,
        encoding: "utf8",
        stdio: "pipe",
      }).trim()
    const planPath = join(game.root, "docs/plans/1-climb.md")
    const was = git("rev-parse", "HEAD")
    try {
      const v1 = "# Climb\n\n| Stat | Value |\n|---|---|\n| Grip | 3 |\n\n```\nold\n```\n"
      const v2 = "# Climb\n\n| Stat | Value |\n|---|---|\n| Grip | 9 |\n\n```\nnew\n```\n"
      writeFileSync(planPath, v1)
      git("add", "docs/plans/1-climb.md")
      git("commit", "-q", "-m", "Add table and code to climb plan")
      const c1 = git("rev-parse", "HEAD")
      writeFileSync(planPath, v2)
      git("add", "docs/plans/1-climb.md")
      git("commit", "-q", "-m", "Update table 3 to 9 and code old to new")
      const c2 = git("rev-parse", "HEAD")
      const data = game.ask({ now: c2, last: was })
      const step2 = data.steps.find((s) => s.id === c2.slice(0, 8))!
      const step1 = data.steps.find((s) => s.id === c1.slice(0, 8))!
      expect(step2.compared.planDiffs?.["docs/plans/1-climb.md"]).toBeDefined()
      expect(typeof step2.compared.planDiffs?.["docs/plans/1-climb.md"]?.before).toBe("number")
      expect(typeof step2.compared.planDiffs?.["docs/plans/1-climb.md"]?.after).toBe("number")
      // Shared snapshot between step1.after and step2.before points to the same planPool entry.
      expect(step1.compared.planDiffs?.["docs/plans/1-climb.md"]?.after).toBe(step2.compared.planDiffs?.["docs/plans/1-climb.md"]?.before)
      expect(data.planPool?.length).toBe(3)
    } finally {
      git("reset", "-q", "--hard", was)
    }
  })
  it("knows whether players will notice from the author's words", () => {
    const notice = (body: string) => noticeOf(saysOf(body), true)
    expect(notice("## What changes for players\n\nIce is slippery.")).toBe("now")
    expect(notice("## What changes for players\n\n**Nothing.** It is a tidy-up.")).toBe("later")
    expect(notice("## What players may notice\n\n- Ice.")).toBe("now")
    expect(notice("## What it does\n\nIce.")).toBe("unsaid")
    expect(notice("## What changes for players\n\n<!-- write here -->\n\n## Tested\n\nYes")).toBe("unsaid")
    expect(noticeOf(saysOf("## What changes for players\n\nIce."), false)).toBe("none")
  })
})

describe("the page's file", () => {
  it("holds its data so that no text in it can end the script", () => {
    const evil = "</script><script>alert(1)</script><!--"
    const page = html({ ...P, title: evil })
    expect(page).not.toContain(evil)
    expect(page.match(/<script/g)).toHaveLength(2)
    const json = /<script type="application\/json" id="data">(.*?)<\/script>/s.exec(page)![1]!
    expect(JSON.parse(json)).toEqual({ ...P, title: evil })
  })
  it("is one script that runs in a browser, with nothing left of its modules and types", () => {
    const code = script()
    expect(() => new vm.Script(code)).not.toThrow()
    expect(code).not.toMatch(/^\s*(import|export)\b/m)
  })
  it("fetches nothing from anywhere", () => {
    expect(html(P).replace(/<script type="application\/json".*?<\/script>/s, "")).not.toMatch(/(src|href)="?https?:|url\(https?:|@import/)
  })
  it("embeds live config only when requested", () => {
    expect(html(P)).not.toContain('id="live"')
    const liveHtml = html(P, { source: "local", branch: "main", folder: "docs/mechanics" })
    const boot = /<script type="application\/json" id="live">(.*?)<\/script>/s.exec(liveHtml)![1]!
    expect(JSON.parse(boot)).toEqual({ source: "local", branch: "main", folder: "docs/mechanics" })
  })
})

describe("local working-tree view", () => {
  it("collects uncommitted local edits and compares them against main", () => {
    const icePath = join(game.root, "docs/mechanics/ice.md")
    const before = readFileSync(icePath, "utf8")
    try {
      writeFileSync(icePath, before.replace("Floors that slide.", "Floors that slide and shimmer."))
      const local = game.ask({ includeLocal: true, source: "local" })
      expect(local.source).toBe("local")
      expect(local.mechanics["ice"]?.text).toEqual(["Floors that slide and shimmer."])
      expect(local.local?.dirty).toBe(true)
      expect(local.local?.compared.stated.find((s) => s.id === "ice")?.how).toBe("words")
      expect(local.local?.compared.before["ice"]?.text).toEqual(["Floors that slide."])
      const fromMain = game.ask({ includeLocal: true, source: "main" })
      expect(fromMain.source).toBe("main")
      expect(fromMain.mechanics["ice"]?.text).toEqual(["Floors that slide."])
      expect(fromMain.local?.compared.stated.find((s) => s.id === "ice")?.how).toBe("words")
      expect(fromMain.local?.compared.after["ice"]?.text).toEqual(["Floors that slide and shimmer."])
    } finally {
      writeFileSync(icePath, before)
    }
  })
})

describe("the command", () => {
  const main = resolve(import.meta.dirname, "main.ts")
  const run = (...args: string[]) =>
    execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", main, ...args], {
      cwd: game.root,
      encoding: "utf8",
      stdio: "pipe",
    })
  const state = () =>
    execFileSync("git", ["count-objects", "-v"], { cwd: game.root, encoding: "utf8" }) +
    execFileSync("git", ["status", "--porcelain", "--branch"], { cwd: game.root, encoding: "utf8" })

  it("writes the page inside .git and changes nothing else", { timeout: 30_000 }, () => {
    const before = state()
    const out = run("--no-open", "--offline").trim()
    expect(out).toBe(join(game.root, ".git/mechanics/overview.html"))
    expect(readFileSync(out, "utf8")).toContain("<title>Hopper: mechanics</title>")
    expect(state()).toBe(before)
    // Making it is no look at what is new.
    expect(existsSync(join(game.root, ".git/mechanics/looks.json"))).toBe(false)
  })

  // The one test that opens something: with a stand-in for the browser, which only Linux finds by a plain name.
  it.runIf(process.platform === "linux")("remembers what was shown, and not when the same is shown twice", { timeout: 30_000 }, () => {
    const bin = mkdtempSync(join(tmpdir(), "bin-"))
    writeFileSync(join(bin, "xdg-open"), `#!/bin/sh\necho "$1" >> ${bin}/opened\n`, { mode: 0o755 })
    const git = (...a: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], {
        cwd: game.root,
        encoding: "utf8",
        stdio: "pipe",
      }).trim()
    const look = () => {
      const env = { ...process.env, PATH: `${bin}:${process.env["PATH"]}` }
      const page = readFileSync(
        execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", main, "--offline"], {
          cwd: game.root,
          env,
          encoding: "utf8",
          stdio: "pipe",
        }).trim(),
        "utf8",
      )
      return (JSON.parse(/id="data">(.*?)<\/script>/s.exec(page)![1]!) as Overview).since
    }
    const was = git("rev-parse", "HEAD")
    try {
      expect(look()).toMatchObject({ looked: false })
      git("commit", "-q", "--allow-empty", "-m", "Something new (#20)")
      const once = look()
      expect(once).toMatchObject({ looked: true, count: 1, id: was.slice(0, 8) })
      expect(look()).toEqual(once)
      expect(readFileSync(join(bin, "opened"), "utf8")).toContain("overview.html")
    } finally {
      git("reset", "-q", "--hard", was)
      rmSync(bin, { recursive: true, force: true })
    }
  })

  it("puts it where it is told, and says so where it has no GitHub to ask", { timeout: 30_000 }, () => {
    const to = mkdtempSync(join(tmpdir(), "out-"))
    try {
      const out = run("--no-open", "--out", join(to, "a/map.html")).trim()
      expect(readFileSync(out, "utf8")).toContain("They are read from GitHub, and this project isn’t there.")
    } finally {
      rmSync(to, { recursive: true, force: true })
    }
  })
})
