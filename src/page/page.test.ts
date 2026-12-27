// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { hopper, type Hopper } from "../overview/hopper.fixture.ts"
import type { Compared, Mech, Overview } from "../overview/types.ts"
import { hashOf, headline, opening, sidesOf, start } from "./app.ts"
import { excerpt, paired, reworded, type Piece } from "./diff.ts"
import { search, stemsOf } from "./find.ts"
import { areaName, layOut, paintOf, type Layout } from "./map.ts"
import { changedIn, comparedOf, panelOf, shareOf, tagOf, type Pair, type Panel, type View } from "./panels.ts"
import { heldOf, linksOf, threadsOf, tipSpot, wallOf, type Box, type Room, type Spots } from "./wall.ts"
import { bits, digits, firstSentence, listed, plain, planName, plural, shortPath, type Bit } from "./words.ts"

let game: Hopper
let P: Overview
beforeAll(() => {
  game = hopper()
  P = game.ask()
}, 60_000)
afterAll(() => game.end())

const show = (
  view: View,
  pair?: Pair,
  more: { after?: boolean; q?: string; lit?: "gaps" | "cut"; data?: Overview; clean?: boolean } = {},
): Panel => {
  const { after = true, q = "", data = P, clean = false } = more
  const g = layOut(data, comparedOf(data, pair), after)
  return panelOf({ P: data, g, after, all: false, clean, q, ...(pair ? { pair } : {}), ...(more.lit ? { lit: more.lit } : {}) }, view)
}
/** A sentence as a reader sees it, with -[what went]- and +[what came]+. */
const said = (t: Bit[]) => t.map((b) => (!("x" in b) ? b.k : b.is === "del" ? `-[${b.x}]-` : b.is === "ins" ? `+[${b.x}]+` : b.x)).join("")
/** A panel as a reader sees it: a line for each thing in it. */
const read = (p: Panel) =>
  [
    p.title,
    p.meta,
    ...p.groups.flatMap((g) => [
      g.title && `# ${g.title}`,
      ...(g.text ?? []).map(said),
      g.flag && `! ${g.flag}`,
      ...(g.points ?? []).map((t) => `- ${said(t)}`),
      ...(g.rows ?? []).flatMap((r) => [
        `> ${[r.num, r.name, r.note, r.sub, r.percent !== undefined && `${Math.round(r.percent)}%`, r.still && "!"].filter(Boolean).join(" | ")}`,
        ...(r.quote ?? []).map((q) => `" ${said(q)}`),
      ]),
      g.end && `. ${g.end}`,
    ]),
  ].filter(Boolean)

/** A game with this many mechanics, in a few areas or many. Each needs one that came long before, and one that many need. */
const large = (n: number, areas = 8): Overview => ({
  ...P,
  areas: Object.fromEntries(Array.from({ length: areas }, (_, i) => [`a${i}`, `Area ${i}`])),
  mechanics: Object.fromEntries(
    Array.from({ length: n }, (_, i): [string, Mech] => [
      `m${i}`,
      {
        ...P.mechanics["ice"]!,
        area: `a${(i * i) % areas}`,
        name: ["Double jump", "Doors that open once", "Guards who fall asleep on duty", "Rope"][i % 4]!,
        needs: i > 9 ? [`m${i - 10}`, `m${i % 7}`] : [],
      },
    ]),
  ),
  roadmap: [],
})
const LAPTOP: Room = { w: 1440, h: 780, top: 58, listed: false }
const WINDOWS = [LAPTOP, { ...LAPTOP, w: 1366, h: 650 }, { ...LAPTOP, w: 1280, h: 680 }, { ...LAPTOP, w: 1920, h: 960 }]
const on = (data: Overview, room: Room, D?: Compared<Mech | number>, after = true) => {
  const g = layOut(data, D, after)
  return { g, wall: wallOf(g, (a) => areaName(data, a), room) }
}
const over = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
/** Two notes that cover each other. Those in a pile do so on purpose. */
const covered = (at: Spots) => {
  const all = Object.entries(at).filter(([, b]) => b.k !== "pile")
  return all.flatMap(([id, a], i) => all.slice(i + 1).flatMap(([other, b]) => (over(a, b) ? [`${id} ${other}`] : [])))
}
/** The points a line made of straight pieces goes through, a few pixels apart. */
const points = (d: string) => {
  const out: [number, number][] = []
  let [x, y] = [0, 0]
  for (const [, how, rest] of d.matchAll(/([MHV])([^MHV]+)/g)) {
    const n = rest!.trim().split(" ").map(Number)
    const [toX, toY] = how === "M" ? [n[0]!, n[1]!] : how === "H" ? [n[0]!, y] : [x, n[0]!]
    const steps = how === "M" ? 1 : Math.ceil(Math.max(Math.abs(toX - x), Math.abs(toY - y)) / 3) || 1
    for (let k = 1; k <= steps; k++) out.push([x + ((toX - x) * k) / steps, y + ((toY - y) * k) / steps])
    ;[x, y] = [toX, toY]
  }
  return out
}
const behind = (d: string, at: Spots) => Object.keys(at).filter((id) => points(d).some(([x, y]) => over(at[id]!, { x, y, w: 0, h: 0 })))

describe("the wall", () => {
  it("shows every mechanic once, by area, with no note over another", () => {
    for (const data of [P, large(55), large(150), large(90, 24), large(40, 1)]) {
      for (const room of [...WINDOWS, { ...LAPTOP, w: 390, h: 844 }, { ...LAPTOP, w: 830 }]) {
        for (const listed of [false, true]) {
          const { g, wall } = on(data, { ...room, listed })
          expect(Object.keys(wall.at).sort()).toEqual(Object.keys(data.mechanics).sort())
          expect(covered(wall.at)).toEqual([])
          expect(wall.heads.map((a) => a.area)).toEqual(g.areas)
          for (const b of Object.values(wall.at)) expect(b.x >= 0 && b.x + b.w <= wall.W && b.y >= 0 && b.y + b.h <= wall.H).toBe(true)
        }
      }
    }
  })

  it("puts what players have first in its area, and what was cut last", () => {
    const { g } = on(P, LAPTOP)
    const order = ["live", "off", "building", "planned", "idea", "cut"]
    for (const area of g.areas) {
      const states = g.ids.filter((id) => g.placed[id]!.area === area).map((id) => order.indexOf(g.M[id]!.state))
      expect(states).toEqual([...states].sort())
    }
    // Among those in the same state, the files' order stays.
    expect(g.ids).toEqual(["jump", "run", "climb", "spikes", "stomp", "platforms", "ghost", "ice", "lives"])
  })

  it("leaves a note where it is when a change turns it live", () => {
    const D = comparedOf(P, { change: 14 })!
    const [now, then] = [layOut(P), layOut(P, D)]
    expect([now.M["climb"]!.state, then.M["climb"]!.state]).toEqual(["off", "live"])
    expect(then.ids.filter((id) => P.mechanics[id])).toEqual(now.ids)
  })

  it("fits 55 mechanics in a laptop's window, also beside a list", () => {
    for (const listed of [false, true]) expect(on(large(55), { ...LAPTOP, listed }).wall.H).toBeLessThanOrEqual(780 - 58 - 46)
  })

  it("is only squeezed by a list: every note keeps its row and its neighbours", () => {
    for (const room of WINDOWS) {
      const [open, shut] = [true, false].map((listed) => on(large(55), { ...room, listed }).wall.rows)
      expect(open).toEqual(shut)
    }
  })

  it("keeps every mechanic in its place on both sides of a comparison", () => {
    const D = comparedOf(P, { change: 14 })!
    const [before, after] = [on(P, LAPTOP, D, false), on(P, LAPTOP, D, true)]
    expect(before.wall).toEqual(after.wall)
    expect(before.g.M["dash"]!.gone).toBe("yet")
    expect(after.g.M["dash"]!.gone).toBeUndefined()
    expect([before.g.M["climb"]!.state, after.g.M["climb"]!.state]).toEqual(["off", "live"])
    for (const id of before.g.ids) expect(heldOf(before.g, id, LAPTOP, 300)).toEqual(heldOf(after.g, id, LAPTOP, 300))
  })

  it("keeps the notes around a card in place when what it needs changes", () => {
    const stomp: Mech = { ...P.mechanics["stomp"]!, needs: ["run"] }
    const D: Compared<Mech | number> = { ...comparedOf(P, { change: 14 })!, before: {}, after: { stomp } }
    const [before, after] = [false, true].map((side) => layOut(P, D, side)) as [Layout, Layout]
    const held = heldOf(before, "stomp", LAPTOP, 300)
    expect(held).toEqual(heldOf(after, "stomp", LAPTOP, 300))
    expect(held.left.sort()).toEqual(["jump", "run"])
    // Each side has a line only to what it needs then.
    const tied = (g: Layout) => threadsOf(g, "stomp", held).filter((l) => l.to === "stomp")
    expect([tied(before), tied(after)].map((all) => all.map((l) => l.from))).toEqual([["jump"], ["run"]])
  })

  it("ties nothing to a mechanic that the version shown doesn't have", () => {
    const D = comparedOf(P, { change: 14 })!
    const [before, after] = [on(P, LAPTOP, D, false), on(P, LAPTOP, D, true)]
    expect([before.g.rev["jump"]!.includes("dash"), after.g.rev["jump"]!.includes("dash")]).toEqual([false, true])
    expect([before, after].map(({ g, wall }) => linksOf(g, wall).length)).toEqual([7, 8])
    const held = heldOf(before.g, "jump", LAPTOP, 300)
    expect(held.right).toContain("dash")
    expect(threadsOf(before.g, "jump", held).some((l) => l.to === "dash")).toBe(false)
    expect(threadsOf(before.g, "dash", heldOf(before.g, "dash", LAPTOP, 300)).filter((l) => !l.far)).toEqual([])
  })

  it("runs no line behind a note that it doesn't belong to", () => {
    for (const data of [P, large(55), large(150)]) {
      for (const room of WINDOWS) {
        const { g, wall } = on(data, room)
        const links = linksOf(g, wall)
        expect(links).toHaveLength(Object.values(data.mechanics).flatMap((m) => m.needs).length)
        for (const l of links) expect(behind(l.d, wall.at)).toEqual([])
      }
    }
  })

  it("gives each area its colour in the config's order, and starts over after ten", () => {
    const data = large(60, 12)
    expect(["a0", "a1", "a9", "a10", "a11"].map((a) => paintOf(data, a))).toEqual(["a0", "a1", "a9", "a0", "a1"])
    // A file can name an area that the config doesn't have. The check says so, and the note is still there.
    const lost = { ...P, mechanics: { ...P.mechanics, ice: { ...P.mechanics["ice"]!, area: "attic" } } }
    expect(on(lost, LAPTOP).wall.heads.at(-1)!.area).toBe("attic")
  })

  it("stands when nothing is there, and when two need each other or one that is gone", () => {
    expect(on({ ...P, mechanics: {}, roadmap: [] }, LAPTOP).wall).toMatchObject({ at: {}, heads: [] })
    const m = (needs: string[]): Mech => ({ ...P.mechanics["lives"]!, needs })
    const { g, wall } = on({ ...P, mechanics: { a: m(["b"]), b: m(["a"]), c: m(["gone", "c"]) } }, LAPTOP)
    expect(linksOf(g, wall)).toHaveLength(2)
    const held = heldOf(g, "a", LAPTOP, 300)
    expect([held.left, held.right]).toEqual([["b"], []])
  })
})

describe("a note picked up", () => {
  it("has what it needs on its left and what relies on it on its right", () => {
    for (const data of [P, large(55), large(150)]) {
      const g = layOut(data)
      for (const room of WINDOWS) {
        for (const id of g.ids) {
          const { at, card, left, right, farLeft, farRight, H, piles } = heldOf(g, id, room, 400)
          expect(left.sort()).toEqual([...new Set(g.M[id]!.needs)].sort())
          for (const n of [...left, ...farLeft]) expect(at[n]!.x + at[n]!.w).toBeLessThan(card.x)
          for (const n of [...right, ...farRight]) if (at[n]!.k !== "pile") expect(at[n]!.x).toBeGreaterThan(card.x + card.w)
          expect(covered(at)).toEqual([])
          for (const b of Object.values(at)) expect(b.x >= 0 && b.x + b.w <= room.w && b.y >= 0 && b.y + b.h <= H).toBe(true)
          // Every other note is in the pile of its area.
          const seen = Object.values(at).filter((b) => b.k !== "pile").length
          expect(seen + piles.reduce((n, p) => n + p.ids.length, 0)).toBe(g.ids.length)
        }
      }
    }
  })

  it("holds one that half the game relies on, and says how many there was no room for", () => {
    const data = large(150)
    for (let i = 1; i < 100; i++) data.mechanics[`m${i}`]!.needs = ["m0"]
    const g = layOut(data)
    const held = heldOf(g, "m0", LAPTOP, 400)
    expect(covered(held.at)).toEqual([])
    const shown = held.right.filter((id) => held.at[id]!.k === "one").length
    expect(shown).toBeGreaterThan(40)
    expect(held.heads.map((a) => a.words)).toContain(`Rely on it: ${shown} of ${held.right.length}, the rest are in the piles`)
  })

  it("spreads a pile out", () => {
    const g = layOut(large(55))
    const area = heldOf(g, "m0", LAPTOP, 400).piles.find((p) => p.ids.length > 1)!
    const held = heldOf(g, "m0", LAPTOP, 400, area.area)
    const fan = area.ids.map((id) => held.at[id]!)
    expect(fan.every((b) => b.k === "fan" && b.y >= 0 && b.y + b.h <= area.y)).toBe(true)
    expect(fan.flatMap((a, i) => fan.slice(i + 1).filter((b) => over(a, b)))).toEqual([])
  })

  it("stands from top to bottom on a phone: needs, card, relied on by", () => {
    const { at, card } = heldOf(layOut(P), "stomp", { w: 390, h: 844, top: 200, listed: false }, 500)
    expect(at["jump"]!.y + at["jump"]!.h).toBeLessThan(card.y)
    expect(at["spikes"]!.y).toBeGreaterThan(card.y + card.h)
  })

  it("keeps the small card in the window, and off what it is about where it can", () => {
    const [W, H] = [1000, 600]
    for (const x of [0, 450, 900]) {
      for (const y of [0, 280, 550]) {
        const about = { x, y, w: 100, h: 50 }
        const at = tipSpot(about, [], 300, 200, W, H)
        const tip = { ...at, w: 300, h: 200 }
        expect(over(tip, about)).toBe(false)
        expect(tip.x >= 0 && tip.x + tip.w <= W && tip.y >= 0 && tip.y + tip.h <= H + 2).toBe(true)
      }
    }
  })
})

describe("what changed in a text", () => {
  const old = (all: Piece[]) => all.map((p) => ("x" in p ? p.x : "del" in p ? p.del : "")).join("")
  const now = (all: Piece[]) => all.map((p) => ("x" in p ? p.x : "ins" in p ? p.ins : "")).join("")

  it("is shown word by word", () => {
    expect(reworded("You can jump, twice.", "You can jump, and glide.")).toEqual([
      { x: "You can jump, " },
      { del: "twice" },
      { ins: "and glide" },
      { x: "." },
    ])
    expect(reworded("Same.", "Same.")).toEqual([{ x: "Same." }])
    expect([reworded("", "New."), reworded("Old.", ""), reworded("", "")]).toEqual([[{ ins: "New." }], [{ del: "Old." }], []])
  })

  it("loses no word: what stayed and what went is the old text, what stayed and what came the new one", () => {
    const words = ["run", "jump", "a", "the", "wall", "wall-climb", "it’s", "1.5", "50%", ",", ".", "(", ")", "é", "…", "→", "🐸"]
    let seed = 11
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const gaps = [" ", " ", " ", "", "  ", "\n"]
    const text = () => Array.from({ length: next(25) }, () => gaps[next(6)]! + words[next(words.length)]!).join("") + gaps[next(6)]!
    /** Some words of a text taken out, and others put in. */
    const edited = (s: string) => s.replace(/\S+/g, (w) => (next(5) === 0 ? words[next(words.length)]! : next(7) === 0 ? "" : w))
    for (let i = 0; i < 1500; i++) {
      const a = text()
      const b = i % 3 === 0 ? text() : edited(a)
      const all = reworded(a, b)
      expect([old(all), now(all)]).toEqual([a, b])
      const [x, y] = [Array.from({ length: next(5) }, text), Array.from({ length: next(5) }, text)]
      const both = paired([...x, a], [b, ...y])
      expect(both.flatMap(([p]) => (p === null ? [] : [p]))).toEqual([...x, a])
      expect(both.flatMap(([, p]) => (p === null ? [] : [p]))).toEqual([b, ...y])
    }
  })

  it("compares a rewritten paragraph with the one it came from, and two that are too different not at all", () => {
    const [a, b, c] = ["Hold the button to run.", "Turn at full speed and you skid.", "Nothing like the others at all."]
    expect(paired([a, b], [c, a, "Turn at top speed and you skid."])).toEqual([
      [null, c],
      [a, a],
      [b, "Turn at top speed and you skid."],
    ])
    expect(paired([a], [c])).toEqual([
      [a, null],
      [null, c],
    ])
  })

  it("is cut to a few words around it in a list", () => {
    const long = "This part of the text is long and stays just as it was before the change, all of it."
    expect(excerpt(reworded(`${long} Jump high.`, `${long} Jump far.`))).toEqual([
      { x: "… change, all of it. Jump " },
      { del: "high" },
      { ins: "far" },
      { x: "." },
    ])
  })
})

describe("a change on the wall", () => {
  /** Hopper with one more open change, that edits a mechanic's file in every way. */
  const edited = (edit: Partial<Mech>): Overview => {
    const run = { ...P.mechanics["run"]!, ...edit }
    const c = P.changes.find((o) => o.number === 14)!
    const stated = [{ id: "run", how: "words" as const, edited: ["text", "Known gaps", "what it needs"] }]
    const compared: Compared = { ...c.compared, before: {}, after: { run }, stated, mark: { run: "small" }, still: [], size: {}, plans: [] }
    return { ...P, changes: [{ ...c, compared }] }
  }
  const pair = { change: 14 }

  it("shows a rewritten mechanic word by word: its text, its sections and what it needs", () => {
    const data = edited({
      text: ["Hold the button to run, fast enough to clear three blocks. Turn at full speed and you skid."],
      sections: [
        { title: "What playing showed", text: ["It is fun."], points: [] },
        { title: "Known gaps", text: [], points: ["You can outrun the camera."] },
      ],
      needs: ["jump"],
    })
    const all = read(show({ k: "mech", id: "run" }, pair, { data }))
    expect(all.slice(2, all.indexOf("# How sure is this?"))).toEqual([
      "# With #14",
      "The author rewrote the description.",
      "The author edited: Known gaps.",
      "It now also needs Jump.",
      "Hold the button to run+[, fast enough to clear three blocks]+. Turn at full speed and you skid.",
      "# What playing showed",
      "+[It is fun.]+",
      "# Known gaps",
      "- -[The skid is silent.]-",
      "- +[You can outrun the camera.]+",
    ])
    const list = read(show({ k: "cmp" }, pair, { data }))
    expect(list).toContain('" Hold the button to run+[, fast enough to clear three blocks]+. Turn at full speed and you skid.')
    expect(list).toContain('" Known gaps: -[The skid is silent.]-')
    expect(list).toContain('" Needs: +[Jump]+')
  })

  it("can be read without what was taken out, and in Before as it was", () => {
    const data = edited({ text: ["Hold the button to sprint. Turn at full speed and you skid."], sections: [] })
    const whole = read(show({ k: "mech", id: "run" }, pair, { data })).join("\n")
    expect(whole).toContain("to -[run]- +[sprint]+.")
    expect(whole).toContain("# Known gaps\n- -[The skid is silent.]-")
    const clean = read(show({ k: "mech", id: "run" }, pair, { data, clean: true })).join("\n")
    expect(clean).toContain("Hold the button to sprint. Turn")
    expect(clean).not.toMatch(/\[|Known gaps\n/)
    const before = read(show({ k: "mech", id: "run" }, pair, { data, after: false })).join("\n")
    expect(before).toContain("Hold the button to run. Turn at full speed and you skid.\n# Known gaps\n- The skid is silent.")
  })

  it("keeps the links of what stayed, and says when only they changed", () => {
    const data = edited({
      text: ["Hold the button to [run](#ice). Turn at full speed and you skid."],
      sections: P.mechanics["run"]!.sections,
    })
    expect(read(show({ k: "cmp" }, pair, { data }))).toContain('" Only its links or formatting.')
    const text = show({ k: "mech", id: "run" }, pair, { data }).groups[1]!.text![0]!
    expect(text).toContainEqual({ k: "run", go: { mech: "ice" } })
  })

  it("says so when only a section's links changed, and takes no notice of spaces", () => {
    const { text, sections } = P.mechanics["run"]!
    const data = edited({
      text: text.map((t) => t.replaceAll(" ", "  ")),
      sections: [{ ...sections[0]!, points: ["The [skid](#ice) is silent."] }],
    })
    data.changes[0]!.compared.stated[0]!.edited = ["Known gaps"]
    expect(read(show({ k: "cmp" }, pair, { data }))).toContain('" Only its links or formatting.')
  })

  it("puts a few words on each note, and the same shares as in the list", () => {
    const D = comparedOf(P, pair)!
    const s = { P, g: layOut(P, D), pair, after: true, all: false, q: "" }
    expect(["climb", "spikes", "dash", "jump", "ice"].map((id) => tagOf(s, id))).toEqual(["Off → Live", "Rewritten", "Added", "", ""])
    expect(tagOf({ ...s, after: false, g: layOut(P, D, false) }, "dash")).toBe("Not there yet")
    const rows = show({ k: "cmp" }, pair).groups.flatMap((g) => g.rows ?? [])
    for (const id of Object.keys(D.size)) {
      const row = rows.find((r) => r.go && "mech" in r.go && r.go.mech === id && r.percent !== undefined)!
      expect(Math.round(row.percent!)).toBe(shareOf(D, id))
      expect(!!row.still).toBe(D.still.includes(id))
    }
    expect(changedIn(s.g, D).sort()).toEqual(["climb", "dash", "jump", "run", "spikes"])
  })
})

describe("finding", () => {
  const find = (q: string) => search(P, layOut(P), q)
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
  it("searches code paths, switches, and substrings only as fallbacks and shows why", () => {
    expect(find("src").ids).toEqual([])
    const byCode = find("climb.gd")
    expect(byCode.kind).toBe("code")
    expect(byCode.ids).toContain("climb")
    expect(byCode.why?.["climb"]).toContain("Code: src/climb.gd")
    expect(read(show({ k: "results" }, undefined, { q: "climb.gd" }))).toContain("Matched in code paths or switches.")
    const bySwitch = find("double_jump")
    expect(bySwitch.kind).toBe("code")
    expect(bySwitch.ids).toContain("jump")
    expect(bySwitch.why?.["jump"]).toEqual(["Switch: double_jump"])
    const byPart = find("atform")
    expect(byPart.kind).toBe("part")
    expect(byPart.ids).toContain("platforms")
    const partPanel = panelOf({ P, g: layOut(P), after: true, all: false, q: "atform", lit: undefined }, { k: "results" })
    expect(partPanel.meta).toBe("No word begins with that. These contain it.")
    expect(partPanel.groups[0]!.quote!.some((b) => "x" in b && b.hit && b.x.toLowerCase() === "atform")).toBe(true)
    // Primary match ("ice") must not pull in substring matches ("twice").
    expect(find("ice").kind).toBeUndefined()
    expect(find("ice").ids).toEqual(["ice"])
  })
  it("combines state filter and search query, and shows all results when asked", () => {
    expect(read(show({ k: "results" }, undefined, { q: "jump", lit: "cut" }))[0]).toBe("“jump” among cut: none")
    const many = large(20)
    const g = layOut(many)
    const limited = panelOf({ P: many, g, after: true, all: false, q: "area", lit: undefined }, { k: "results" })
    expect(limited.groups.filter((gr) => gr.look === "hit")).toHaveLength(12)
    expect(limited.groups.at(-1)!.more?.words).toBe("Show all 20")
    const expanded = panelOf({ P: many, g, after: true, all: true, q: "area", lit: undefined }, { k: "results" })
    expect(expanded.groups.filter((gr) => gr.look === "hit")).toHaveLength(20)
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
      "> Platforms that fall | #16, code of 1 mechanic, conflicts",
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
    // What the author states, what was found in the code and what can't be known are not mixed.
    expect(all.filter((l) => String(l).startsWith("#"))).toEqual([
      "# What is left",
      "# In the way",
      "# How sure is this?",
      "# Open changes that touch it (2)",
      "# Read more, and where its code is",
    ])
    expect(all).toContain("No other mechanic. Everything it needs is live.")
    expect(all).toContain("> Dash, and a faster run | #14, its file")
    expect(all).toContain("The state is checked against climbing in the code. The description is written by hand.")
    for (const id of Object.keys(P.mechanics)) expect(read(show({ k: "mech", id }))).toContain("# How sure is this?")
    expect(read(show({ k: "mech", id: "lives" })).at(-1)).toBe(
      "The state and the description are written by hand. No switch in the code can confirm them.",
    )
    const spikes: Mech = { ...P.mechanics["spikes"]!, state: "off", needs: ["climb", "ice"] }
    expect(read(show({ k: "mech", id: "spikes" }, undefined, { data: { ...P, mechanics: { ...P.mechanics, spikes } } }))).toContain(
      "Wall climb (switched off), Ice (idea)",
    )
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
      "#14, opened 10 February 2026. Touches 5 mechanics. 40% of its code belongs to no mechanic, so the wall shows only part of it.",
      "# What changes for players",
      "A dash that goes through foes, and a faster run.",
      "- A sound for it.",
    ])
    for (const line of [
      "> Wall climb | Switched off → Live",
      "> Foes with spikes | Description rewritten",
      '" Some foes can’t be landed on. +[A dash goes through them.]+',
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
      "5 lines of game code changed. The mechanics don’t name their code here, so the wall can’t show which ones that touches.",
    )
    expect(one).toContain("# Where the code changed")
    expect(one.join()).not.toContain("belong")
    expect(read(show({ k: "cmp" }, { since: true }, { data: light })).join("\n")).toMatch(/#13, 9 February, \d+ lines? of code/)
    expect(read(show({ k: "changes" }, undefined, { data: light })).join()).not.toMatch(/code of|no mechanic owns/)
  })

  it("say nothing of the code when nobody said which files are the game's", () => {
    const quiet = <T extends { compared: Compared<Mech | number> }>(c: T): T => ({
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
    expect(one).toContain('" Some ground moves+[, and carries you with it]+.')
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
      "#view=next",
      "#change=14&view=wall",
      `#step=${P.steps[0]!.id}`,
      "#since=",
    ])
      expect(hashOf(opening(P, hash))).toBe(hash)
    for (const hash of ["", "#change=99", "#mechanic=gone", "#nonsense"]) expect(opening(P, hash).view).toEqual({ k: "wall" })
  })
})

describe("the page", () => {
  const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!
  const button = (words: string) =>
    [...document.querySelectorAll<HTMLElement>("button")].find(
      (b) => b.textContent!.includes(words) && !b.closest(".hid") && !b.dataset["id"],
    )!
  const note = (id: string) => $(`[data-id=${id}]`)
  const title = () => $("#head")?.textContent
  const press = (key: string, at: Element = document.activeElement!) =>
    at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
  const open = (data = P) => {
    document.body.innerHTML = `<div id="app"></div><script type="application/json" id="data"></script>`
    $("#data").textContent = JSON.stringify(data)
    start()
  }
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal("scrollTo", () => {})
    Object.assign(window, { innerWidth: 1440, innerHeight: 780 })
    Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() }, configurable: true })
    // Nothing is laid out here, and so every element would count as out of sight.
    Object.defineProperty(HTMLElement.prototype, "offsetParent", { get: () => document.body, configurable: true })
    location.hash = ""
    open()
  })
  afterEach(() => vi.useRealTimers())

  it("draws every mechanic as a button that says what its look means", () => {
    expect(document.querySelectorAll("[data-id]")).toHaveLength(9)
    expect(note("run").getAttribute("aria-label")).toBe("Run and skid, Live, in Moves, has known gaps")
    expect(note("climb").className).toBe("n k-wall a0 s-off")
    expect($(".panel")).toBeNull()
    // One stop for the Tab key; the arrows go on from there.
    expect(document.querySelectorAll("[data-id][tabindex='0']")).toHaveLength(1)
  })

  it("picks a note up, puts the rest in piles, and puts it back where it was", () => {
    const tile = note("stomp")
    const at = tile.getAttribute("style")
    tile.click()
    expect(title()).toBe("Stomp")
    expect(note("stomp")).toBe(tile)
    expect(document.activeElement).toBe($("#head"))
    expect(["jump", "spikes", "run"].map((id) => note(id).className.split(" ")[1])).toEqual(["k-one", "k-one", "k-pile"])
    // Lines wait until the notes have landed.
    const lines = () => $(".ln-one").getAttribute("d")
    expect(lines()).toBe("")
    vi.advanceTimersByTime(500)
    expect(lines()!.match(/M/g)).toHaveLength(2)
    note("jump").click()
    expect($(".trail").textContent).toBe("← Whole wallStompJump")
    button("← Whole wall").click()
    vi.advanceTimersByTime(500)
    expect($(".card")).toBeNull()
    expect(tile.getAttribute("style")).toBe(at)
  })

  it("lets nothing fly for who asked for less motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    note("stomp").click()
    expect($(".ln-one").getAttribute("d")).not.toBe("")
    expect($(".card").className).not.toContain("away")
    vi.unstubAllGlobals()
  })

  it("moves with the arrow keys, and Escape goes back a step at a time", () => {
    note("climb").focus()
    press("ArrowRight")
    const next = (document.activeElement as HTMLElement).dataset["id"]!
    expect(next).not.toBe("climb")
    expect(document.querySelectorAll("[data-id][tabindex='0']")).toHaveLength(1)
    button("What’s next").click()
    button("Wall climb").click()
    expect(title()).toBe("Wall climb")
    press("ArrowLeft")
    expect(document.activeElement).toBe(note("jump"))
    press("Escape")
    expect(title()).toBe("What comes next")
    expect(document.activeElement).toBe(note("climb"))
    press("Escape")
    expect($(".panel")).toBeNull()
  })

  it("spreads a pile out and gathers it, with the focus", () => {
    note("stomp").click()
    const pile = $("[data-pile=levels]")
    pile.click()
    expect(pile.getAttribute("aria-expanded")).toBe("true")
    expect((document.activeElement as HTMLElement).className).toContain("k-fan")
    press("Escape")
    expect(pile.getAttribute("aria-expanded")).toBe("false")
    expect(document.activeElement).toBe(pile)
    expect(title()).toBe("Stomp")
  })

  it("numbers what comes next, and rings the note that a row is about", () => {
    button("What’s next").click()
    expect(note("climb").getAttribute("aria-label")).toBe("Wall climb, Switched off, in Moves, number 2 on the roadmap")
    expect(note("climb").querySelector(".num")!.textContent).toBe("2")
    button("Wall climb").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
    expect(note("climb").className).toContain("ring")
    button("Close").click()
    expect($(".num")).toBeNull()
  })

  it("shows an open change on the wall, and the game without it", () => {
    button("Changes 5").click()
    button("Dash, and a faster run").click()
    expect($("header").className).toBe("top vs on")
    expect(note("climb").textContent).toBe("Wall climbOff → Live")
    expect(note("jump").textContent).toBe("Jump!20%")
    expect(note("jump").querySelector(".pc")!.className).toBe("pc big")
    expect(note("ice").className).toContain("mute may")
    expect(note("lives").className).toContain("mute")
    const places = () => [...document.querySelectorAll("[data-id]")].map((n) => n.getAttribute("style"))
    const was = places()
    button("Before").click()
    expect(places()).toEqual(was)
    expect($("header").className).toBe("top vs")
    expect(note("dash").textContent).toBe("DashNot there yet")
    expect($("[data-lit=live]").textContent).toBe("Live5 → 7")
    button("Stop comparing").click()
    expect(note("dash")).toBeNull()
    expect(title()).toBe("5 open changes")
  })

  it("shows the text that a change rewrote, and goes through the changed notes", () => {
    location.hash = "#change=14&mechanic=spikes"
    open()
    const card = () => $(".words > :not(.hid)")
    expect(card().querySelector("ins")!.textContent).toBe("A dash goes through them.")
    button("Show only the new text").click()
    expect(card().querySelector("ins")).toBeNull()
    expect($(".walk").textContent).toBe("Changed note 5 of 5←→")
    const next = $("[aria-label='Next changed note']")
    next.focus()
    next.click()
    expect($(".walk").textContent).toContain("Changed note 1 of 5")
    expect(document.activeElement).toBe(next)
  })

  it("draws every link when asked, and none before", () => {
    expect($(".ln-all").getAttribute("d")).toBe("")
    button("Show all 7 links").click()
    expect($(".ln-all").getAttribute("d")!.match(/M/g)).toHaveLength(7)
    button("Hide the 7 links").click()
    expect($(".ln-all").getAttribute("d")).toBe("")
  })

  it("says a little about a note that is pointed at", () => {
    note("stomp").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
    vi.advanceTimersByTime(200)
    expect($(".tip").textContent).toBe("StompLive, in FoesLand on a foe to flatten it.Needs JumpRelied on by Foes with spikes")
  })

  it("keeps the caret in the search field while it finds", () => {
    const field = $("input") as HTMLInputElement
    field.focus()
    field.value = "ice"
    field.dispatchEvent(new Event("input", { bubbles: true }))
    expect(title()).toBe("“ice” is in 1 mechanic")
    expect(document.activeElement).toBe(field)
    expect([note("ice"), note("jump")].map((n) => n.className.includes("mute"))).toEqual([false, true])
    expect($(".hit")).toBeNull() // Only its name has the word, and a name is not a quote.
  })

  it("keeps the focus in the search field while a note is picked up, which one letter doesn't put back", () => {
    note("stomp").click()
    const field = $("input") as HTMLInputElement
    const type = (q: string) => ((field.value = q), field.dispatchEvent(new Event("input", { bubbles: true })))
    field.focus()
    type("i")
    expect([title(), document.activeElement]).toEqual(["Stomp", field])
    type("ic")
    expect([title(), document.activeElement]).toEqual(["“ic” is in 1 mechanic", field])
    type("")
    expect([$(".panel"), document.activeElement]).toEqual([null, field])
    note("stomp").click()
    button("What’s next").focus()
    button("What’s next").click()
    expect(document.activeElement).toBe(button("What’s next"))
  })

  it("keeps the names when zoomed out a little, and only the colours when they no longer fit", () => {
    const zoomOut = $("[aria-label='Zoom out']")
    zoomOut.click()
    expect($(".now").textContent).toBe("77%")
    expect($(".app").className).not.toContain("far")
    // Never under 12 pixels on the screen.
    expect(parseFloat(note("jump").style.fontSize) * (1 / 1.3)).toBeCloseTo(12)
    open(large(150))
    for (let i = 0; i < 2; i++) $("[aria-label='Zoom out']").click()
    expect($(".app").className).toContain("far")
  })

  it("rings a note no longer once the focus leaves the row about it", () => {
    button("What’s next").click()
    button("Wall climb").focus()
    expect(note("climb").className).toContain("ring")
    button("Ice").focus()
    expect([note("climb"), note("ice")].map((n) => n.className.includes("ring"))).toEqual([false, true])
    button("Close").focus()
    expect($(".n.ring")).toBeNull()
  })

  it("says of a mechanic that isn't there only where it is", () => {
    location.hash = "#change=14&mechanic=jump"
    open()
    button("Before").click()
    expect(note("dash").textContent).toBe("DashNot there yet")
    button("← Whole wall").click()
    note("dash").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
    vi.advanceTimersByTime(200)
    expect($(".tip").textContent).toBe("DashNot there yet, in MovesIt is there in After.")
    expect($(".n.ring")).toBeNull()
  })

  it("leads back to a note from a change opened on its card, which starts with what changed", () => {
    location.hash = "#change=14&mechanic=spikes"
    open()
    button("Show only the new text").click()
    button("Open changes that touch it").click()
    button("Foes that turn round").click()
    expect(title()).toBe("Foes that turn round")
    button("← Back").click()
    expect(title()).toBe("Foes with spikes")
    expect(button("Show only the new text")).toBeDefined()
  })

  it("says on a phone whether the way back is to the wall or to a list", () => {
    Object.assign(window, { innerWidth: 390, innerHeight: 844 })
    note("stomp").click()
    expect($(".trail button").textContent).toBe("← Whole wall")
    button("Next").click()
    button("Wall climb").click()
    expect($(".trail button").textContent).toBe("← Back")
  })

  it("lights up a state, and puts it out again", () => {
    button("Cut").click()
    expect(title()).toBe("Cut: 1")
    expect(note("jump").className).toContain("mute")
    button("Cut").click()
    expect($(".panel")).toBeNull()
  })

  it("never drops the focus when what had it is gone", () => {
    button("Changes 5").click()
    button("What the check covers").click()
    button("← Back").focus()
    button("← Back").click()
    expect(document.activeElement).toBe($("#head"))
    button("Close").focus()
    button("Close").click()
    expect((document.activeElement as HTMLElement).dataset["id"]).toBeDefined()
  })

  it("stands with no mechanics at all, and without the open changes", () => {
    const { since: _, ...rest } = P
    open({ ...rest, mechanics: {}, roadmap: [], changes: [], steps: [], changesMissing: "It was made offline." })
    expect($(".board").textContent).toBe("No mechanic has a file yet.")
    button("Changes 0").click()
    expect($(".panel").textContent).toContain("It was made offline.")
  })

  it("draws directional hover links and rings even when all links are hidden", () => {
    expect($(".ln-in").getAttribute("d")).toBe("")
    expect($(".ln-out").getAttribute("d")).toBe("")
    note("stomp").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
    vi.advanceTimersByTime(200)
    expect($(".ln-in").getAttribute("d")!.match(/M/g)).toHaveLength(1)
    expect($(".ln-inArr").getAttribute("d")!.match(/M/g)).toHaveLength(1)
    expect($(".ln-out").getAttribute("d")!.match(/M/g)).toHaveLength(1)
    expect($(".ln-outArr").getAttribute("d")!.match(/M/g)).toHaveLength(1)
    expect(note("jump").className).toContain("ring-in")
    expect(note("spikes").className).toContain("ring-out")
  })

  it("supports arrow chevrons on full web links and 2nd-hop notes on narrow desktops", () => {
    const links = linksOf(layOut(P), wallOf(layOut(P), (a) => areaName(P, a), LAPTOP))
    expect(links.every((l) => l.arrow.startsWith("M") && l.arrow.includes("L"))).toBe(true)
    const chain = large(12, 4)
    chain.mechanics["m0"]!.needs = []
    for (let i = 1; i < 6; i++) chain.mechanics[`m${i}`]!.needs = [`m${i - 1}`]
    const held = heldOf(layOut(chain), "m2", { w: 900, h: 700, top: 58, listed: false }, 300)
    expect(held.farLeft).toContain("m0")
    expect(held.farRight).toContain("m4")
  })

  it("supports /, b, [, ], Escape in search, and flank ArrowRight focusing card head", () => {
    press("/")
    expect(document.activeElement).toBe($("input"))
    const field = $("input") as HTMLInputElement
    field.value = "ice"
    field.dispatchEvent(new Event("input", { bubbles: true }))
    press("Escape")
    expect(field.value).toBe("")
    expect($(".panel")).toBeNull()

    location.hash = "#change=14"
    open()
    press("b")
    expect($("header").className).toBe("top vs")
    press("b")
    expect($("header").className).toBe("top vs on")
    press("]")
    expect($(".walk").textContent).toContain("Changed note 1 of 5")
    press("[")
    expect($(".walk").textContent).toContain("Changed note 5 of 5")
    // Alt (macOS Option) and Ctrl+Alt (Windows AltGr) must also work for [ and ].
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "]", altKey: true, bubbles: true, cancelable: true }))
    expect($(".walk").textContent).toContain("Changed note 1 of 5")
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "[", ctrlKey: true, altKey: true, bubbles: true, cancelable: true }),
    )
    expect($(".walk").textContent).toContain("Changed note 5 of 5")

    location.hash = "#mechanic=stomp"
    open()
    note("jump").focus()
    press("ArrowRight")
    expect(document.activeElement).toBe($("#head"))
  })

  it("goes back to the change with Escape, after ] picked up its first note from the list", () => {
    open()
    button("Changes 5").click()
    button("Dash, and a faster run").click()
    press("]")
    expect($(".walk").textContent).toContain("Changed note 1 of 5")
    press("]")
    press("Escape")
    expect($("header").className).toBe("top vs on")
    expect($(".panel h2").textContent).toBe("Dash, and a faster run")
  })

  it("keeps the wall at 100% on a touchpad swipe and zooms on pinch", () => {
    const board = $(".board")
    board.dispatchEvent(new WheelEvent("wheel", { deltaY: 12, deltaMode: 0, bubbles: true, cancelable: true }))
    expect($(".now").textContent).toBe("100%")
    const pinch = Object.assign(new WheelEvent("wheel", { deltaY: -30, deltaMode: 0, bubbles: true, cancelable: true }), {
      ctrlKey: true,
    })
    board.dispatchEvent(pinch)
    expect($(".now").textContent).not.toBe("100%")
  })

  it("round-trips state, side=before, and view=wrong in hash and resets state on popstate", () => {
    for (const hash of ["#change=14&side=before", "#state=live", "#find=jump&state=live", "#view=wrong"])
      expect(hashOf(opening(P, hash))).toBe(hash)
    expect(plain("*soft* **bold** `code`")).toBe("soft bold code")
    expect(bits(P, "*soft*")).toEqual([{ x: "soft", italic: true }])
    open()
    // Back from comparison clears header and notes.
    button("Changes 5").click()
    button("Dash, and a faster run").click()
    expect($("header").className).toBe("top vs on")
    history.replaceState(null, "", "#")
    window.dispatchEvent(new PopStateEvent("popstate"))
    expect($("header").className).toBe("top")
    expect(note("dash")).toBeNull()
    // Back from state filter clears aria-pressed and search filter.
    button("Planned").click()
    expect($("[data-lit=planned]").getAttribute("aria-pressed")).toBe("true")
    history.replaceState(null, "", "#")
    window.dispatchEvent(new PopStateEvent("popstate"))
    expect($("[data-lit=planned]").getAttribute("aria-pressed")).toBe("false")
    expect($(".panel")).toBeNull()
    // Back from second picked-up note resets trail so it doesn't duplicate.
    note("stomp").click()
    note("jump").click()
    expect($(".trail").textContent).toBe("← Whole wallStompJump")
    history.replaceState(null, "", "#mechanic=stomp")
    window.dispatchEvent(new PopStateEvent("popstate"))
    expect($(".trail").textContent).toBe("← Whole wallStomp")
  })

  it("keeps multiple folds expanded independently on a card", () => {
    location.hash = "#mechanic=climb"
    open()
    button("Open changes that touch it").click()
    button("Read more, and where its code is").click()
    expect(button("Open changes that touch it").getAttribute("aria-expanded")).toBe("true")
    expect(button("Read more, and where its code is").getAttribute("aria-expanded")).toBe("true")
  })

  it("opens bundled plans inline and toggles word-by-word plan diffs", () => {
    expect(hashOf(opening(P, "#plan=docs%2Fplans%2F1-climb.md"))).toBe("#plan=docs%2Fplans%2F1-climb.md")
    location.hash = "#mechanic=climb"
    open()
    button("Read more, and where its code is").click()
    button("Plan 1: climb").click()
    expect(title()).toBe("Climb")
    expect($(".panel").textContent).toContain("Mechanics using this plan")
    expect($(".panel").textContent).toContain("Wall climb")

    // In PR #18, the plan diff opens word by word and toggles cleanly back and forth.
    location.hash = "#change=18"
    open()
    expect($(".panel").textContent).toContain("Plans changed")
    button("Climb").click()
    expect(title()).toBe("Climb")
    expect($(".panel").textContent).toContain("Showing changes word by word")
    button("Show only the new text").click()
    expect($(".panel").textContent).not.toContain("Showing changes word by word")
    expect(button("Show what changed in the plan")).toBeDefined()
    button("Show what changed in the plan").click()
    expect($(".panel").textContent).toContain("Showing changes word by word")

    // Prototype properties like #plan=constructor must not open a blank plan panel.
    expect(opening(P, "#plan=constructor").view).toEqual({ k: "wall" })
  })

  it("renders preformatted table/code diffs and ordered/nested/checkbox lists in plans", () => {
    const beforePlan = {
      path: "docs/plans/1-climb.md",
      title: "Climb",
      blocks: [
        { k: "li" as const, text: "First step", depth: 0, num: "1." },
        { k: "li" as const, text: "Sub-step", depth: 1 },
        { k: "li" as const, text: "Verify grip", depth: 0, checked: false },
      ],
      sections: [
        {
          title: "Numbers",
          blocks: [
            { k: "pre" as const, table: true as const, text: "| Stat | Value |\n|---|---|\n| Grip | 3 |" },
            { k: "pre" as const, lang: "gd", text: "const MODE = 'old'" },
          ],
        },
      ],
    }
    const afterPlan = {
      ...beforePlan,
      blocks: [
        beforePlan.blocks[0]!,
        beforePlan.blocks[1]!,
        { k: "li" as const, text: "Verify grip", depth: 0, checked: true },
      ],
      sections: [
        {
          title: "Numbers",
          blocks: [
            { k: "pre" as const, table: true as const, text: "| Stat | Value |\n|---|---|\n| Grip | 9 |" },
            { k: "pre" as const, lang: "gd", text: "const MODE = 'new'" },
          ],
        },
        { title: "Phase", blocks: [] },
        { title: "Tests", blocks: [{ k: "p" as const, text: "Run new phase one test." }] },
        { title: "Phase two", blocks: [] },
        { title: "Tests", blocks: [{ k: "p" as const, text: "Run phase two test." }] },
      ],
    }
    const beforeWithDupes = {
      ...beforePlan,
      sections: [
        ...beforePlan.sections,
        { title: "Phase", blocks: [] },
        { title: "Tests", blocks: [{ k: "p" as const, text: "Run old phase one test." }] },
        { title: "Phase two", blocks: [] },
        { title: "Tests", blocks: [{ k: "p" as const, text: "Run phase two test." }] },
      ],
    }
    const withPlan: Overview = {
      ...P,
      plans: { ...P.plans, "docs/plans/1-climb.md": afterPlan },
      changes: P.changes.map((c) =>
        c.number === 18
          ? { ...c, compared: { ...c.compared, planDiffs: { "docs/plans/1-climb.md": { before: beforeWithDupes, after: afterPlan } } } }
          : c,
      ),
    }
    location.hash = "#change=18&plan=docs%2Fplans%2F1-climb.md"
    open(withPlan)
    const pres = [...document.querySelectorAll(".plan-pre")]
    expect(pres).toHaveLength(2)
    expect(pres[0]!.querySelector("del")!.textContent).toContain("3")
    expect(pres[0]!.querySelector("ins")!.textContent).toContain("9")
    expect(pres[1]!.querySelector("del")!.textContent).toContain("old")
    expect(pres[1]!.querySelector("ins")!.textContent).toContain("new")
    const items = [...document.querySelectorAll(".pl-li")]
    expect(items[0]!.querySelector(".pl-mk")!.textContent).toBe("1.")
    expect(items[1]!.getAttribute("style")).toContain("margin-left:18px")
    expect(items[2]!.querySelector(".pl-mk del")!.textContent).toBe("☐")
    expect(items[2]!.querySelector(".pl-mk ins")!.textContent).toBe("☑")

    // Duplicate "Tests" sections are paired by position, not collapsed by title Map.
    const testGroups = [...document.querySelectorAll(".panel .g")].filter((el) => el.querySelector("h3")?.textContent === "Tests")
    expect(testGroups).toHaveLength(2)
    expect(testGroups[0]!.querySelector("del")!.textContent).toContain("old")
    expect(testGroups[0]!.querySelector("ins")!.textContent).toContain("new")
    expect(testGroups[1]!.textContent).toContain("Run phase two test.")
    expect(testGroups[1]!.querySelector("del")).toBeNull()
  })
})
