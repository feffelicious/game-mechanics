import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  createIdeaMechanic,
  ideaMarkdown,
  reorderRoadmap,
  reorderRoadmapText,
  roadmapHashOf,
  setAgreedInText,
  setMechanicAgreed,
  slugOf,
} from "./edit.ts"
import { hopper, type Hopper } from "./overview/hopper.fixture.ts"

describe("owner file edits", () => {
  const games: Hopper[] = []
  const make = () => {
    const g = hopper()
    games.push(g)
    return g
  }
  afterEach(() => {
    while (games.length > 0) games.pop()!.end()
  })

  it("slugifies names cleanly", () => {
    expect(slugOf("Wall Climb!")).toBe("wall-climb")
    expect(slugOf("  Café & Dash 2  ")).toBe("cafe-dash-2")
  })

  it("sets, replaces, and clears agreed without disturbing the rest of a mechanic file", () => {
    const plain = "---\nname: Ice\narea: levels\nstate: idea\ndepends_on: [run]\n---\n\nFloors that slide.\n"
    const stamped = setAgreedInText(plain, "2026-03-01")
    expect(stamped).toBe("---\nname: Ice\narea: levels\nstate: idea\nagreed: 2026-03-01\ndepends_on: [run]\n---\n\nFloors that slide.\n")
    expect(setAgreedInText(stamped, "2026-04-12")).toBe(
      "---\nname: Ice\narea: levels\nstate: idea\nagreed: 2026-04-12\ndepends_on: [run]\n---\n\nFloors that slide.\n",
    )
    expect(setAgreedInText(stamped, null)).toBe(plain)
    // Preserves CRLF line endings on Windows.
    const crlf = plain.replaceAll("\n", "\r\n")
    expect(setAgreedInText(crlf, "2026-03-01")).toContain("state: idea\r\nagreed: 2026-03-01\r\n")
    expect(() => setAgreedInText(plain, "tomorrow")).toThrow(/YYYY-MM-DD/)
  })

  it("reorders numbered roadmap entries while keeping multi-line items, intro, gaps, headings, and trailing lists", () => {
    const before =
      "# Roadmap\n\nWhat comes next.\n\n1. **Play it.** With a friend\n   who has never seen it.\n2. [Wall climb](climb.md), for everyone.\n3. Ideas: [Ice](ice.md).\n\nNot mechanics:\n\n- A name for the cat.\n"
    const after = reorderRoadmapText(before, [1, 2, 0])
    expect(after).toBe(
      "# Roadmap\n\nWhat comes next.\n\n1. [Wall climb](climb.md), for everyone.\n2. Ideas: [Ice](ice.md).\n3. **Play it.** With a friend\n   who has never seen it.\n\nNot mechanics:\n\n- A name for the cat.\n",
    )
    expect(() => reorderRoadmapText(before, [0, 0, 1])).toThrow(/Invalid roadmap order/)
    expect(() => reorderRoadmapText(before, [0, 1])).toThrow(/Expected 3 positions/)

    // Preserves blank lines, headings, bullets, and indented second paragraphs between numbered entries.
    const rich = [
      "# Roadmap",
      "",
      "1. **Play it.**",
      "",
      "   Indented second paragraph for Play it.",
      "",
      "2. [Wall climb](climb.md)",
      "",
      "## Later milestone",
      "",
      "- Note between milestones.",
      "",
      "3. Ideas: [Ice](ice.md) and [Ghost](ghost.md).",
      "   - Indented sub-bullet under entry 3.",
      "",
    ].join("\n")
    expect(reorderRoadmapText(rich, [0, 1, 2])).toBe(rich)
    expect(reorderRoadmapText(rich, [1, 0, 2])).toBe(
      [
        "# Roadmap",
        "",
        "1. [Wall climb](climb.md)",
        "",
        "2. **Play it.**",
        "",
        "   Indented second paragraph for Play it.",
        "",
        "## Later milestone",
        "",
        "- Note between milestones.",
        "",
        "3. Ideas: [Ice](ice.md) and [Ghost](ghost.md).",
        "   - Indented sub-bullet under entry 3.",
        "",
      ].join("\n"),
    )

    // Leaves a separate numbered list under a later heading completely untouched.
    const withSecondList = [
      "# Roadmap",
      "",
      "1. **Play it.**",
      "2. [Wall climb](climb.md)",
      "",
      "## Rules",
      "",
      "1. Never break saves.",
      "2. Keep notes short.",
      "",
    ].join("\n")
    expect(reorderRoadmapText(withSecondList, [1, 0])).toBe(
      [
        "# Roadmap",
        "",
        "1. [Wall climb](climb.md)",
        "2. **Play it.**",
        "",
        "## Rules",
        "",
        "1. Never break saves.",
        "2. Keep notes short.",
        "",
      ].join("\n"),
    )

    // Supports markdown all-1. ordered lists and keeps their 1. style intact.
    const allOnes = "# Roadmap\n\n1. **Play it.**\n1. [Wall climb](climb.md)\n1. [Ice](ice.md)\n"
    expect(reorderRoadmapText(allOnes, [1, 2, 0])).toBe(
      "# Roadmap\n\n1. [Wall climb](climb.md)\n1. [Ice](ice.md)\n1. **Play it.**\n",
    )
  })

  it("writes agreed, roadmap order, and new idea stubs on disk safely, rejecting stale roadmap hashes with 409", () => {
    const g = make()
    const stamped = setMechanicAgreed(g.root, "docs/mechanics", "ice", "2026-03-10")
    expect(stamped).toEqual({ file: "docs/mechanics/ice.md", agreed: "2026-03-10" })
    expect(readFileSync(join(g.root, "docs/mechanics/ice.md"), "utf8")).toContain("agreed: 2026-03-10")

    setMechanicAgreed(g.root, "docs/mechanics", "ice", null)
    expect(readFileSync(join(g.root, "docs/mechanics/ice.md"), "utf8")).not.toContain("agreed:")

    const roadPath = join(g.root, "docs/mechanics/roadmap.md")
    const origText = readFileSync(roadPath, "utf8")
    const origHash = roadmapHashOf(origText)
    // LF and CRLF yield the same roadmap hash.
    expect(roadmapHashOf(origText.replaceAll("\n", "\r\n"))).toBe(origHash)

    reorderRoadmap(g.root, "docs/mechanics", [1, 0, 2], origHash)
    const road = readFileSync(roadPath, "utf8")
    expect(road).toContain("1. [Wall climb](climb.md), for everyone.\n2. **Play it.**")

    // Reusing the old hash after the file changed fails with HTTP 409 status without touching the file.
    let err: (Error & { status?: number }) | undefined
    try {
      reorderRoadmap(g.root, "docs/mechanics", [0, 1, 2], origHash)
    } catch (e) {
      err = e as Error & { status?: number }
    }
    expect(err?.status).toBe(409)
    expect(readFileSync(roadPath, "utf8")).toBe(road)

    // External modification also invalidates the current hash.
    const currentHash = roadmapHashOf(road)
    writeFileSync(roadPath, `${road}\n- Extra note.\n`, "utf8")
    expect(() => reorderRoadmap(g.root, "docs/mechanics", [0, 1, 2], currentHash)).toThrow(/changed on disk/)

    const created = createIdeaMechanic(g.root, "docs/mechanics", {
      name: "Grapple hook",
      area: "moves",
      description: "Swing across wide gaps.",
      dependsOn: ["jump"],
    })
    expect(created).toEqual({ id: "grapple-hook", file: "docs/mechanics/grapple-hook.md" })
    expect(existsSync(join(g.root, created.file))).toBe(true)
    expect(readFileSync(join(g.root, created.file), "utf8")).toBe(
      ideaMarkdown({ name: "Grapple hook", area: "moves", description: "Swing across wide gaps.", dependsOn: ["jump"] }),
    )

    // Refuses duplicates, bad areas, path traversal, and unknown dependencies.
    expect(() => createIdeaMechanic(g.root, "docs/mechanics", { name: "Grapple hook", area: "moves", description: "Again." })).toThrow(/already exists/)
    expect(() => createIdeaMechanic(g.root, "docs/mechanics", { name: "X", area: "bogus", description: "Bad area." })).toThrow(/Unknown area/)
    expect(() => setMechanicAgreed(g.root, "docs/mechanics", "../evil", "2026-03-10")).toThrow(/Invalid mechanic id/)
    expect(() =>
      createIdeaMechanic(g.root, "docs/mechanics", { name: "Jetpack", area: "moves", description: "Fly.", dependsOn: ["nope"] }),
    ).toThrow(/Unknown dependency/)
  })
})
