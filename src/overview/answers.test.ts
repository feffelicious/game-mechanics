import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { answersOf } from "./answers.ts"

const NAMES = {
  run: { name: "Run and skid" },
  climb: { name: "Wall climb" },
  ice: { name: "Ice" },
  melt: { name: "Melting ice" },
}
const read = (body: string) => answersOf(body, NAMES, "docs/mechanics")
const one = (body: string, at = 0) => read(`## Answers to comments\n\n${body}`)!.comments[at]!

describe("the answers in a pull request's description", () => {
  it("are read as they were asked for", () => {
    const body = `## What changes for players

Nothing yet.

## Answers to comments

Agreed: 2026-02-12

### Run and skid (\`run\`)

> Louder.
>
> And I want to see it.

It screeches now,
and leaves a mark. See [the ice](docs/mechanics/ice.md).

- One more thing.

Changed: \`run\`, \`ice\`

Question: Should the marks stay?
- Yes
- No, they fade

### A new idea

> Ice that melts.

Added.

Changed: \`melt\`

## Tested

Yes.
`
    const said = {
      agreed: "2026-02-12",
      text: [],
      comments: [
        {
          note: "run",
          title: "Run and skid",
          said: "Louder.\n\nAnd I want to see it.",
          text: ["It screeches now, and leaves a mark. See [the ice](#ice)."],
          points: ["One more thing."],
          changed: ["run", "ice"],
          ask: { words: "Should the marks stay?", options: ["Yes", "No, they fade"] },
        },
        { title: "", said: "Ice that melts.", text: ["Added."], points: [], changed: ["melt"] },
      ],
    }
    expect(read(body)).toEqual(said)
    // GitHub's own editor ends its lines as Windows does.
    expect(read(body.replaceAll("\n", "\r\n"))).toEqual(said)
  })

  it("are read from the form in the README", () => {
    const form = /```\n(## Answers to comments[\s\S]+?)\n```/.exec(readFileSync(join(import.meta.dirname, "../../README.md"), "utf8"))![1]!
    const names = { climb: { name: "Wall climb" }, jump: { name: "Jump" }, ghost: { name: "Race your own ghost" } }
    const { comments } = answersOf(form, names, "docs/mechanics")!
    expect(comments).toMatchObject([
      { note: "climb", changed: ["climb", "jump"], ask: { options: ["Yes", "No"] } },
      { title: "", said: "The owner's words.", changed: ["ghost"] },
    ])
  })

  it("are none without the section, whatever else it says", () => {
    for (const body of [
      "",
      "## What changes for players\n\n> Nothing.\n\nChanged: `run`",
      "I wrote the answers to comments in the code.",
      "```\n## Answers to comments\n\n### Ice\n\n> a\n\nb\n```",
      "<!--\n## Answers to comments\n\n### Ice\n\n> a\n-->",
      "## Answers to comments\n\n## Tested\n\nYes.",
      "> ## Answers to comments\n> ### Ice",
    ])
      expect(read(body)).toBeUndefined()
  })

  it("are found under a heading of another kind or level", () => {
    for (const title of [
      "# Answers to comments",
      "### Answers to your comments:",
      "**Answers to comments**",
      "## Replies to the comments",
      "##Answers to comments ##",
    ])
      expect(read(`${title}\n\n#### Ice\n\n> Colder.\n\nDone.`)?.comments).toEqual([
        { note: "ice", title: "Ice", said: "Colder.", text: ["Done."], points: [], changed: [] },
      ])
  })

  it("know the note by its name, its file or a link to it", () => {
    for (const title of [
      "### Run and skid",
      "### `run`",
      "### 1. Run and skid (`run`)",
      "### Comment 1: **Run and skid**",
      "### [Run and skid](docs/mechanics/run.md)",
      "### [Skidding](https://example.com/blob/main/docs/mechanics/run.md)",
      "### Run and skid (docs/mechanics/run.md)",
      "### run.md",
      "### RUN AND SKID",
      "### Run and skid: louder",
      "**Run and skid**",
      "1. Run and skid",
      // At the level of the section itself.
      "## Run and skid",
    ])
      expect(one(`${title}\n\n> Louder.\n\nDone.`)).toMatchObject({ note: "run", title: "Run and skid", said: "Louder.", text: ["Done."] })
    expect(one("### The draft\n\n> Shorter.\n\nDone.")).toEqual({
      title: "The draft",
      said: "Shorter.",
      text: ["Done."],
      points: [],
      changed: [],
    })
    for (const part of ["### The draft\n\n“Shorter.”", "## The draft\n\n> Shorter.", "### The draft as a whole\n\n> Shorter."])
      expect(one(`### Ice\n\n> a\n\nb\n\n${part}\n\nDone.`, 1)).toMatchObject({ said: "Shorter.", text: ["Done."] })
    expect(one("> Louder.\n\nDone.")).toMatchObject({ title: "", said: "Louder.", text: ["Done."] })
  })

  it("know what changed in most ways to say it", () => {
    const changed = (line: string) => one(`### Ice\n\n> a\n\n${line}`).changed
    for (const line of [
      "Changed: `run`, `ice`",
      "**Changed:** run, ice",
      "**Changed**: run and ice.",
      "- Changed: Run and skid, Ice",
      "Changed notes: [Run and skid](docs/mechanics/run.md) and [Ice](docs/mechanics/ice.md)",
      "changed: docs/mechanics/run.md, docs/mechanics/ice.md",
      "Changed:\n\n- `run`: it is louder\n- `ice`",
    ])
      expect(changed(line)).toEqual(["run", "ice"])
    for (const line of ["Changed: nothing", "Changed: Nothing, it is planned.", "Changed: none", "Changed:"])
      expect(changed(line)).toEqual([])
    // A name beside a link, or a link beside a name.
    expect(changed("Changed: [Run and skid](docs/mechanics/run.md), `ice` and Wall climb")).toEqual(["run", "ice", "climb"])
    // Nothing is nothing, whatever is named as the reason, and the reason is kept.
    expect(one("### Ice\n\n> a\n\nChanged: nothing (`run` already covers it)")).toMatchObject({
      changed: [],
      text: ["Changed: nothing (`run` already covers it)"],
    })
    // Another list after it is one of its own. Only a name alone still belongs to the first.
    expect(one("### Ice\n\n> a\n\nChanged:\n- `run`\n\n- `climb`\n\n- `ice` still needs playtesting\n- nothing else")).toMatchObject({
      changed: ["run", "climb"],
      points: ["`ice` still needs playtesting", "nothing else"],
    })
    // What no mechanic is called stays, for a person to read.
    expect(one("### Ice\n\n> a\n\nChanged: `ice`, `teapot`")).toMatchObject({ changed: ["ice"], text: ["Changed: `ice`, `teapot`"] })
  })

  it("have a question with its answers, or without", () => {
    const ask = (words: string) => one(`### Ice\n\n> a\n\n${words}`).ask
    expect(ask("**Question:** Colder?\n\nPossible answers:\n1. **Yes**\n2. No")).toEqual({ words: "Colder?", options: ["Yes", "No"] })
    expect(ask("Question:\nHow cold\nshould it be?")).toEqual({ words: "How cold should it be?", options: [] })
    expect([ask("Question: none"), ask("Question:")]).toEqual([undefined, undefined])
    // What follows the answers is no answer.
    expect(one("### Ice\n\n> a\n\nQuestion: Colder?\n- Yes\n\nI would.\n\n- So far")).toMatchObject({
      ask: { options: ["Yes"] },
      text: ["I would."],
      points: ["So far"],
    })
  })

  it("take a day of agreement only where one is written", () => {
    const agreed = (line: string) => read(`## Answers to comments\n\n${line}\n\n### Ice\n\n> a\n\nb`)!.agreed
    for (const line of ["Agreed: 2026-02-12", "**Agreed:** 2026-02-12.", "Agreed by the owner on 2026-02-12", "- agreed 2026-02-12"])
      expect(agreed(line)).toBe("2026-02-12")
    for (const line of ["Agreed: not yet", "Not agreed: 2026-02-12", "Agreed: YYYY-MM-DD", "Agreed: 2026-13-45", "> Agreed: 2026-02-12"])
      expect(agreed(line)).toBeUndefined()
  })

  it("lose no answer to a heading, a comment that never ends or a block of code", () => {
    expect(one("### Ice\n\n> a\n\n#### Why\n\nBecause.\n\n```\nx <- 1\n```\n\n<details>\n\n<!-- so\n\nMore.")).toMatchObject({
      text: ["Why", "Because.", "x <- 1", "<!-- so", "More."],
    })
    expect(read("## Answers to comments\n\nHello.\n\n### Ice\n\n> a\n\nb\n\n### Tests\n\nThey pass.")).toMatchObject({
      text: ["Hello.", "Tests", "They pass."],
      comments: [{ text: ["b"] }],
    })
  })

  it("stand anything", () => {
    const evil = `<img src=x onerror=alert(1)>`
    expect(one(`### ${evil}\n\n> ${evil}\n\n${evil} [a](javascript:alert(1))`)).toEqual({
      title: evil,
      said: evil,
      text: [`${evil} [a](javascript:alert(1))`],
      points: [],
      changed: [],
    })
    // Names that every object in JavaScript answers to.
    expect(one("### constructor\n\n> a\n\nChanged: `__proto__`, `toString`")).toMatchObject({ title: "constructor", changed: [] })
    const long = "x".repeat(60_000)
    expect(one(`### Ice\n\n> ${long}\n\n${long}`).said.length).toBeLessThan(5000)
    const many = read(`## Answers to comments\n${"\n### Ice\n\n> a\n\nb\n".repeat(3000)}`)!
    expect(many.comments.length).toBeLessThan(100)
  })

  it("take no time, however they are made", () => {
    const start = performance.now()
    for (const sign of [
      "[",
      "<!--",
      "`",
      "*",
      "(",
      "> ",
      "#",
      " ",
      "[a](",
      "**a",
      "- ",
      "Changed:",
      "```\n",
      "### Ice\n> a\n",
      "Agreed by a ",
    ])
      for (const end of ["", "x", "\n"])
        read(`## Answers to comments\n\n### Ice\n\n> a\n\n${(sign + end).repeat(65_000 / (sign + end).length)}`)
    expect(performance.now() - start).toBeLessThan(10_000)
  })
})
