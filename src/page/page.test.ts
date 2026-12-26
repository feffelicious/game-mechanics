// @vitest-environment happy-dom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { hopper, type Hopper } from "../overview/hopper.fixture.ts"
import type { Mech, Overview } from "../overview/types.ts"
import { hashOf, headline, opening, sidesOf, start } from "./app.ts"
import { search, stemsOf } from "./find.ts"
import { layOut } from "./map.ts"
import { comparedOf, panelOf, type Pair, type Panel, type View } from "./panels.ts"
import { bits, digits, firstSentence, listed, plain, planName, plural, shortPath } from "./words.ts"

let game: Hopper
let P: Overview
beforeAll(() => {
  game = hopper()
  P = game.ask()
}, 60_000)
afterAll(() => game.end())

const show = (view: View, pair?: Pair, more: { after?: boolean; q?: string; lit?: "gaps" | "cut"; data?: Overview } = {}): Panel => {
  const { after = true, q = "", data = P } = more
  const g = layOut(data, 90, comparedOf(data, pair), after)
  return panelOf({ P: data, g, after, all: false, q, ...(pair ? { pair } : {}), ...(more.lit ? { lit: more.lit } : {}) }, view)
}
/** A panel as a reader sees it: a line for each thing in it. */
const read = (p: Panel) =>
  [
    p.title,
    p.meta,
    ...p.groups.flatMap((g) => [
      g.title && `# ${g.title}`,
      ...(g.text ?? []).map((t) => t.map((b) => ("x" in b ? b.x : b.k)).join("")),
      g.flag && `! ${g.flag}`,
      ...(g.points ?? []).map((t) => `- ${t.map((b) => ("x" in b ? b.x : b.k)).join("")}`),
      ...(g.rows ?? []).map(
        (r) =>
          `> ${[r.num, r.name, r.note, r.sub, r.percent !== undefined && `${Math.round(r.percent)}%`, r.still && "!"].filter(Boolean).join(" | ")}`,
      ),
      g.end && `. ${g.end}`,
    ]),
  ].filter(Boolean)

describe("the map", () => {
  it("puts what a mechanic needs to its left", () => {
    const g = layOut(P, 90)
    expect(g.depth).toMatchObject({ jump: 0, run: 0, lives: 0, climb: 1, stomp: 1, platforms: 1, ice: 1, spikes: 2, ghost: 2 })
    expect(g.wide).toBe(3)
    expect(g.rev["jump"]!.sort()).toEqual(["climb", "platforms", "stomp"])
  })

  it("keeps every mechanic in its place on both sides of a comparison", () => {
    const D = comparedOf(P, { change: 14 })
    const [before, after] = [layOut(P, 90, D, false), layOut(P, 90, D, true)]
    expect(before.depth).toEqual(after.depth)
    expect(before.M["dash"]!.gone).toBe("yet")
    expect(after.M["dash"]!.gone).toBeUndefined()
    expect([before.M["climb"]!.state, after.M["climb"]!.state]).toEqual(["off", "live"])
  })

  it("ends when two mechanics need each other, and with one that isn't there", () => {
    const m = (needs: string[]): Mech => ({ ...P.mechanics["lives"]!, needs })
    const g = layOut({ ...P, mechanics: { a: m(["b"]), b: m(["a"]), c: m(["gone"]) } }, 90)
    expect(g.depth["c"]).toBe(0)
    expect(g.wide).toBeLessThan(4)
  })

  it("lays out 150 mechanics, and a project with none", () => {
    const mechanics = Object.fromEntries(
      Array.from({ length: 150 }, (_, i) => [
        `m${i}`,
        { ...P.mechanics["ice"]!, name: `A mechanic with a longer name ${i}`, needs: i > 9 ? [`m${i - 10}`, `m${i % 7}`] : [] },
      ]),
    )
    const g = layOut({ ...P, mechanics }, 150)
    expect(g.ids).toHaveLength(150)
    expect(g.widths).toHaveLength(g.wide)
    expect(layOut({ ...P, mechanics: {}, roadmap: [] }, 90).wide).toBe(1)
  })
})

describe("finding", () => {
  const find = (q: string) => search(P, layOut(P, 90), q)
  it("puts a name before a description, and cuts endings", () => {
    expect(stemsOf("Moving platforms, x")).toEqual(["mov", "platform"])
    expect(find("jump").ids).toEqual(["jump"])
    expect(find("foes").ids[0]).toBe("spikes")
    expect(find("levels").ids.length).toBeGreaterThan(1)
  })
  it("gives what has some of the words when nothing has all", () => {
    expect(find("slippery ice")).toMatchObject({ loose: true, ids: ["ice"] })
    expect(find("teapot").ids).toEqual([])
  })
  it("takes signs for what they are", () => {
    expect(() => find("(.*[")).not.toThrow()
    expect(read(show({ k: "results" }, undefined, { q: "c++ teapot" }))[0]).toContain("No mechanic uses the word")
  })
})

describe("the panels", () => {
  it("say what comes next, and what it waits for", () => {
    expect(read(show({ k: "next" }))).toEqual([
      "What comes next",
      "In the order set in the roadmap file",
      "> 1 | Play it | With a friend who has never seen it.",
      "> 2 | Wall climb | For everyone.",
      "> 3 | Ice | Ideas without a plan.",
      ">   | Race your own ghost",
      "# Not mechanics, but still to do",
      "- A name for the cat.",
    ])
  })

  it("sort the open changes by what players will notice", () => {
    expect(read(show({ k: "changes" }))).toEqual([
      "5 open changes",
      "# Players will notice (1)",
      "> Dash, and a faster run | A dash that goes through foes, and a faster run. | #14, code of 3 mechanics",
      "# Doesn’t say what players will notice (1)",
      "These change the game’s code, and the pull request has no section about players.",
      "> Foes that turn round | #15, draft, code of 2 mechanics",
      "# Players notice nothing yet (2)",
      "> A glide | #17, code of 2 mechanics, check fails",
      "> Platforms that fall | #16, code of 1 mechanic",
      "# No game code (1)",
      "> A better plan | #18",
    ])
    expect(read(show({ k: "changes" }, undefined, { data: { ...P, changes: [], changesMissing: "It was made offline." } }))).toEqual([
      "Open changes",
      "It was made offline.",
    ])
  })

  it("show a mechanic with where it stands, what is in the way and how sure that is", () => {
    const all = read(show({ k: "mech", id: "climb" }))
    expect(all.slice(0, 5)).toEqual([
      "Wall climb",
      "Switched off, in Moves. Agreed 31 January 2026",
      "Hold on to walls.",
      "# What is left",
      "- Try it with a controller. See the plan.",
    ])
    expect(all).toContain("No other mechanic. Everything it needs is live.")
    expect(all).toContain("> Dash, and a faster run | #14, its file")
    expect(all).toContain("The state is checked against climbing in the code. The description is written by hand.")
    const lives = read(show({ k: "mech", id: "lives" }))
    expect(lives.filter((l) => l === ". Nothing")).toHaveLength(2)
    expect(lives.at(-1)).toBe("The state and the description are written by hand. No switch in the code can confirm them.")
  })

  it("say of a switch outside the code that the code can't confirm the state", () => {
    const jump: Mech = { ...P.mechanics["jump"]!, switches: [{ name: "JUMP_ON" }] }
    expect(read(show({ k: "mech", id: "jump" }, undefined, { data: { ...P, mechanics: { ...P.mechanics, jump } } }))).toContain(
      "JUMP_ON is set outside the code, so the code can’t confirm the state. The description is written by hand too.",
    )
  })

  it("show what an open change does", () => {
    const all = read(show({ k: "cmp" }, { change: 14 }))
    expect(all.slice(0, 5)).toEqual([
      "Dash, and a faster run",
      "#14, opened 10 February 2026. Touches 5 mechanics. 40% of its code belongs to no mechanic, so the map shows only part of it.",
      "# What changes for players",
      "A dash that goes through foes, and a faster run.",
      "- A sound for it.",
    ])
    for (const line of [
      "> Wall climb | Switched off → Live",
      "> Foes with spikes | Description rewritten",
      "> Dash | Added, live",
      "5 lines of game code changed. 2 of them belong to no mechanic.",
      "! 2 mechanics’ code changed and their descriptions didn’t.",
      "- climbing: off → on",
      "- RUN_SPEED: 180 → 220",
      "- 1 new ability: DASH",
      "> Jump | 3 lines in player.gd, shared with 2 others | 20% | !",
      "# Code that belongs to nobody",
      "> flags.gd | 2 lines | 40%",
      "- How a jump feels. This changes in 1 file.",
      "> #15 Foes that turn round | Builds on this one",
      "> #17 A glide | Can’t both go in without extra work: player.gd",
    ])
      expect(all).toContain(line)
  })

  it("show what the check would find, and a change that can't go in as it is", () => {
    expect(read(show({ k: "cmp" }, { change: 17 }))).toContain("# The check would fail")
    expect(read(show({ k: "cmp" }, { change: 16 }))).toContain(
      "It already conflicts with the game as it is, in level.gd. So this page shows what its author changed, and not how the two would be together or what the check would find.",
    )
  })

  it("say no more of the code than a prototype's files can tell", () => {
    const mechanics = Object.fromEntries(Object.entries(P.mechanics).map(([id, m]) => [id, { ...m, code: [] }]))
    const none = { size: {}, still: [] }
    const changes = P.changes.map((c) => ({ ...c, compared: { ...c.compared, ...none } }))
    const steps = P.steps.map((s) => ({ ...s, compared: { ...s.compared, ...none } }))
    const light: Overview = { ...P, mechanics, changes, steps, code: undefined }
    const one = read(show({ k: "cmp" }, { change: 14 }, { data: light }))
    expect(one[1]).toMatch(/^#14, opened 10 February 2026\. Edits the files of \d mechanics\.$/)
    expect(one).toContain(
      "5 lines of game code changed. The mechanics don’t name their code here, so the map can’t show which ones that touches.",
    )
    expect(one).toContain("# Where the code changed")
    expect(one.join()).not.toContain("belong")
    expect(read(show({ k: "cmp" }, { since: true }, { data: light })).join("\n")).toMatch(/#13, 9 February, \d+ lines? of code/)
    expect(read(show({ k: "changes" }, undefined, { data: light })).join()).not.toMatch(/code of|no mechanic owns/)
  })

  it("say nothing of the code when nobody said which files are the game's", () => {
    const quiet = <T extends { compared: Overview["changes"][number]["compared"] }>(c: T): T => ({
      ...c,
      compared: { ...c.compared, size: {}, files: 0, lines: 0, loose: [] },
    })
    const blind: Overview = { ...P, blind: true, changes: P.changes.map(quiet), steps: P.steps.map(quiet) }
    for (const pair of [{ change: 18 }, { step: P.steps[0]!.id }, { since: true } as const])
      expect(read(show({ k: "cmp" }, pair, { data: blind })).join("\n")).not.toMatch(/no game code/i)
    expect(read(show({ k: "cmp" }, { change: 18 }, { data: blind }))).toContain(
      "The config doesn’t say which files are the game’s code (game_code), so this can’t tell whether it changed.",
    )
  })

  it("show what went in, one by one and together", () => {
    const all = read(show({ k: "cmp" }, { since: true }))
    expect(all.slice(0, 2)).toEqual(["Since 20 January", "2 changes went in. They touch 1 of 9 mechanics."])
    expect(all).toContain("> Platforms that carry you | #13, 9 February, code of 1 mechanic")
    expect(all).toContain("Nothing to compare. The mechanic files are newer than this, so the rest is read from the code.")
    const one = read(show({ k: "cmp" }, { step: P.steps[0]!.id }))
    expect(one.slice(0, 2)).toEqual(["Platforms that carry you", "#13 went in on 9 February 2026. Touches 1 mechanic."])
    expect(one).toContain("> Moving platforms | Description rewritten")
  })

  it("tell a mechanic's own part in a comparison, and that it isn't there yet", () => {
    const pair = { change: 14 }
    expect(read(show({ k: "mech", id: "jump" }, pair)).slice(2, 5)).toEqual([
      "# With #14",
      "Its code changed: 3 lines in player.gd, shared with 2 others. Its own share is 20% of the change.",
      "! Its description didn’t change, so check that it is still true.",
    ])
    expect(read(show({ k: "mech", id: "ice" }, pair))).toContain("Not changed itself. It relies on Run and skid, so it might be affected.")
    expect(read(show({ k: "mech", id: "dash" }, pair, { after: false }))).toEqual(["Dash", "Not there yet", "It is there in After."])
  })

  it("name what the check never checks, and where the files and the code disagree", () => {
    const all = read(show({ k: "check" }))
    expect(all).toContain("- Each ability and flag belongs to exactly one mechanic.")
    expect(all).toContain("- The state of 7 of the 9 mechanics. Only 2 have a switch that the code can confirm: Wall climb and Jump.")
    expect(all.at(-1)).toContain("Of 6 files of game code, 1 is shared by many on purpose and 1 belongs to nobody.")
    const problems = [{ id: "climb", file: "docs/mechanics/climb.md", say: "is off, and its switch is on." }]
    expect(read(show({ k: "wrong" }, undefined, { data: { ...P, problems } }))).toContain("> Wall climb | docs/mechanics/climb.md")
  })
})

describe("the words", () => {
  it("read as a person would write them", () => {
    expect(["switch", "crisis", "ability", "key", "worksite"].map(plural)).toEqual(["switches", "crises", "abilities", "keys", "worksites"])
    expect([listed([]), listed(["a"]), listed(["a", "b", "c"])]).toEqual(["", "a", "a, b and c"])
    expect(digits(1234567)).toBe("1\u00a0234\u00a0567")
    expect(plain("a [b](c) **d** `e`")).toBe("a b d e")
    expect(firstSentence("It is 1.5 m. And more.")).toBe("It is 1.5 m.")
    expect([shortPath("a/b/c.gd"), shortPath("a/b/index.ts")]).toEqual(["c.gd", "b/index.ts"])
    expect([planName("docs/plans/40-a-roof.md"), planName("docs/plans/loose.md")]).toEqual(["Plan 40: a roof", "loose.md"])
  })
  it("lead a link to a mechanic, a file and outside", () => {
    expect(bits(P, "[a](#ice) [b](docs/x.md) [c](https://x.y) [d](#gone)").filter((b) => !("x" in b && b.x === " "))).toEqual([
      { k: "a", go: { mech: "ice" } },
      { k: "b", href: "https://example.com/blob/docs/x.md" },
      { k: "c", href: "https://x.y" },
      { x: "d" },
    ])
  })
  it("say what is shown and how old it is", () => {
    const made = Date.parse(P.made)
    expect(headline(P, undefined, true, made)[1]).toMatch(/^In main since 9 February, \d\d:\d\d\. Read 10 February, \d\d:\d\d\.$/)
    expect(headline(P, undefined, true, made + 3 * 86_400_000)[1]).toContain("This page was made 3 days ago. Make it again")
    expect(headline({ ...P, stale: "it was made offline" }, undefined, true, made)[1]).toContain(
      "It may be out of date: it was made offline.",
    )
    expect(headline(P, { change: 15 }, false)[0]).toBe("With #14, which it builds on.")
    expect(sidesOf(P, { change: 14 })).toEqual([
      ["Before", "Now"],
      ["After", "#14"],
    ])
  })
  it("keep the place in the address", () => {
    for (const hash of [
      "#change=14",
      "#change=14&mechanic=dash",
      "#mechanic=ice",
      "#find=foes",
      "#view=changes",
      `#step=${P.steps[0]!.id}`,
      "#since=",
    ])
      expect(hashOf(opening(P, hash))).toBe(hash)
    for (const hash of ["", "#change=99", "#mechanic=gone", "#nonsense"]) expect(opening(P, hash).view).toEqual({ k: "next" })
  })
})

describe("the page", () => {
  const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!
  const button = (words: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent!.includes(words))!
  const title = () => $("#head").textContent
  beforeEach(() => {
    vi.stubGlobal("scrollTo", () => {})
    Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() }, configurable: true })
    location.hash = ""
    document.body.innerHTML = `<div id="app"></div><script type="application/json" id="data"></script>`
    $("#data").textContent = JSON.stringify(P)
    start()
  })

  it("draws every mechanic as a button that says what its look means", () => {
    expect(document.querySelectorAll("[data-id]")).toHaveLength(9)
    expect($("[data-id=run]").getAttribute("aria-label")).toBe("Run and skid, Live, has known gaps")
    expect($("[data-id=climb]").getAttribute("aria-label")).toBe("Wall climb, Switched off, number 2 on the roadmap")
    // One stop for the Tab key; the arrows go on from there.
    expect(document.querySelectorAll("[data-id][tabindex='0']")).toHaveLength(1)
  })

  it("opens a mechanic, dims what has nothing to do with it, and goes back", () => {
    const tile = $("[data-id=stomp]")
    tile.click()
    expect(title()).toBe("Stomp")
    expect($("[data-id=stomp]")).toBe(tile)
    expect(tile.getAttribute("aria-pressed")).toBe("true")
    expect($("[data-id=run]").className).toContain(" q")
    expect($("[data-id=jump]").className).toContain("near")
    button("← Back").click()
    expect(title()).toBe("What comes next")
  })

  it("shows an open change on the map, and the game without it", () => {
    button("Changes 5").click()
    button("Dash, and a faster run").click()
    expect($("header").className).toBe("top vs on")
    expect($("[data-id=climb]").className).toContain("big")
    expect($("[data-id=climb]").textContent).toBe("Wall climbSwitched off → Live")
    expect(button("Live").textContent).toBe("Live5 → 7")
    button("Before").click()
    expect($("header").className).toBe("top vs")
    expect($("[data-id=dash]").textContent).toBe("DashNot there yet")
    button("Stop comparing").click()
    expect($("[data-id=dash]")).toBeNull()
    expect(title()).toBe("5 open changes")
  })

  it("keeps the caret in the search field while it finds", () => {
    const field = $("input") as HTMLInputElement
    field.focus()
    field.value = "ice"
    field.dispatchEvent(new Event("input", { bubbles: true }))
    expect(title()).toBe("“ice” is in 1 mechanic")
    expect(document.activeElement).toBe(field)
    expect($("[data-id=ice]").className).toContain("near")
    expect($(".hit")).toBeNull() // Only its name has the word, and a name is not a quote.
  })

  it("lights up a state, and puts it out again", () => {
    button("Cut").click()
    expect(title()).toBe("Cut: 1")
    button("Cut").click()
    expect(title()).toBe("What comes next")
  })

  it("moves the focus to the heading when what had it is gone", () => {
    button("What the check covers").click()
    button("← Back").focus()
    button("← Back").click()
    expect(document.activeElement).toBe($("#head"))
  })
})
