/**
 * The owner's comments: where the browser keeps them, which of them a draft has answered, and the texts an agent gets. Pure
 * but for the storage it is handed.
 */
import type { Answer, Change, Overview } from "../overview/types.ts"

export type ClientTaskIntent = "draft" | "plan" | "build" | "review" | "ask"
export type ClientTaskDelivery = "direct" | "draft-pr"
export type ClientTaskStatus = "queued" | "working" | "waiting_for_human" | "done" | "cancelled"

export type ClientTaskQuestion = {
  id: string
  note?: string
  question: string
  options: string[]
  createdAt: string
  answer?: string
  answeredAt?: string
}

export type ClientTaskUpdate = {
  at: string
  by: "human" | "agent"
  kind: "status" | "note" | "reply" | "question" | "answer" | "agreed"
  message: string
  changed?: string[]
  pull?: number
  branch?: string
}

export type ClientTask = {
  id: string
  intent: ClientTaskIntent
  delivery: ClientTaskDelivery
  title: string
  notes: string[]
  pull?: number
  items: { note?: string; name?: string; pull?: number; plan?: string; ask?: string; words: string }[]
  prompt: string
  status: ClientTaskStatus
  createdAt: string
  updatedAt: string
  agent?: string
  summary?: string
  branch?: string
  pr?: number
  changed?: string[]
  agreedAt?: string
  questions: ClientTaskQuestion[]
  updates: ClientTaskUpdate[]
}

/** What a comment is on: a note, a plan, or none. `pull`: the open change it was written at, which is a draft or any other. */
export type Target = {
  note?: string
  name?: string
  plan?: string
  pull?: number
  draft?: true
  /** Set when commenting while reviewing a non-draft code PR. */
  review?: true
  /** The agent's question it answers. */
  ask?: string
  /** The comment whose answer it wants left out. */
  out?: string
}
export type Remark = Target & {
  id: string
  words: string
  /** The day it was sent. */
  sent?: string
  /** The draft that answered it, kept for when that draft is no longer open. */
  answered?: number
}
/** Words that were begun and not added. `edit`: the comment they are to replace. */
export type Begun = Target & { words: string; edit?: string }
export type Talk = {
  remarks: Remark[]
  begun: Record<string, Begun>
  /** The drafts whose agreement was copied, and the day. Only the pull request itself says that one is agreed. */
  agreed: Record<string, string>
}

// ── Where they are kept ─────────────────────────────────────────────────────────────────────────────────────────────
const KEY_OF_TALK = "game-mechanics comments: "
/** The most of one comment, and of all of them, that is read back. */
const WORDS_KEPT = 20_000
const REMARKS_KEPT = 1000

/** Whatever stands in the storage, as comments: what isn't one is left out. */
export function talkFrom(text: string | null): Talk {
  const isThing = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
  const word = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v.slice(0, WORDS_KEPT) : undefined)
  const dayIn = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined)
  const number = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined)
  const full = <T extends object>(o: T) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as { [K in keyof T]: Exclude<T[K], undefined> }
  const target = (v: Record<string, unknown>) =>
    full({
      note: word(v["note"]),
      name: word(v["name"]),
      plan: word(v["plan"]),
      pull: number(v["pull"]),
      draft: v["draft"] === true ? (true as const) : undefined,
      review: v["review"] === true ? (true as const) : undefined,
      ask: word(v["ask"]),
      out: word(v["out"]),
    }) as Target
  let raw: unknown
  try {
    raw = JSON.parse(text ?? "null")
  } catch {
    raw = undefined
  }
  const talk: Talk = { remarks: [], begun: {}, agreed: {} }
  if (!isThing(raw)) return talk
  const seen = new Set<string>()
  for (const v of Array.isArray(raw["remarks"]) ? raw["remarks"].slice(0, REMARKS_KEPT) : []) {
    if (!isThing(v)) continue
    const [id, words] = [word(v["id"]), word(v["words"])]
    if (id === undefined || words === undefined || seen.has(id)) continue
    seen.add(id)
    talk.remarks.push({ id, words, ...target(v), ...full({ sent: dayIn(v["sent"]), answered: number(v["answered"]) }) } as Remark)
  }
  for (const [key, v] of Object.entries(isThing(raw["begun"]) ? raw["begun"] : {})) {
    const words = isThing(v) ? word(v["words"]) : undefined
    if (isThing(v) && words !== undefined) talk.begun[key] = { words, ...target(v), ...full({ edit: word(v["edit"]) }) } as Begun
  }
  for (const [key, v] of Object.entries(isThing(raw["agreed"]) ? raw["agreed"] : {})) {
    const on = dayIn(v)
    if (on !== undefined && number(Number(key)) !== undefined) talk.agreed[key] = on
  }
  return talk
}

export type Store = {
  talk: Talk
  /** Whether the browser keeps them. If not, they are gone with the page. */
  kept: boolean
  change: (how: (talk: Talk) => void) => void
  /** Read them again, when another window wrote them. */
  again: () => void
  key: string
}
/** @param storage may throw: a browser can refuse a page its storage, or not have any */
export function storeOf(project: string, storage: () => Storage | undefined): Store {
  const key = KEY_OF_TALK + project
  const at = (): Storage => {
    const s = storage()
    if (!s) throw new Error("no storage")
    return s
  }
  const store: Store = {
    key,
    talk: talkFrom(null),
    kept: true,
    again() {
      if (!store.kept) return
      try {
        store.talk = talkFrom(at().getItem(key))
      } catch {
        store.kept = false
      }
    },
    change(how) {
      // Another window may have written since: only what is new here is added to that.
      store.again()
      how(store.talk)
      if (!store.kept) return
      try {
        at().setItem(key, JSON.stringify(store.talk))
      } catch {
        store.kept = false
      }
    },
  }
  store.again()
  try {
    // One that reads can still refuse to write, and the page has to say so before anything is typed.
    at().setItem(`${key}?`, "1")
    at().removeItem(`${key}?`)
  } catch {
    store.kept = false
  }
  return store
}

// ── What has become of them ─────────────────────────────────────────────────────────────────────────────────────────
/** Words as they are compared: an agent may change the marks and the spaces, and the words are still the same. */
const sameWords = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/\\([^\p{L}\p{N}\s])/gu, "$1")
    .replace(/[“”„«»"]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()

/** Which sent comment each answer of a draft is for, by its place among the answers. An answer is for one comment only. */
export function answeredBy(c: Change, remarks: Remark[]): Map<number, Remark> {
  const out = new Map<number, Remark>()
  const taken = new Set<Remark>()
  const all = c.answers?.comments ?? []
  const said = all.map((a) => sameWords(a.said))
  const sent = remarks.filter((r) => r.sent !== undefined).map((r) => ({ r, words: sameWords(r.words) }))
  // The one on the same note first, then one that either side has on no note.
  for (const isClose of [true, false]) {
    all.forEach((a, i) => {
      if (out.has(i) || said[i] === "") return
      const fits = (r: Remark) => (isClose ? a.note === r.note : a.note === undefined || r.note === undefined)
      const found = sent.find(({ r, words }) => !taken.has(r) && words === said[i] && fits(r))
      if (!found) return
      out.set(i, found.r)
      taken.add(found.r)
    })
  }
  return out
}

/** `done`: answered by a change that is no longer open. */
export type Fate = { k: "unsent" | "away" } | { k: "answered" | "done"; by: number }
/** What has become of each comment, by its id. */
export function fatesOf(P: Overview, remarks: Remark[]): Map<string, Fate> {
  const by = new Map<string, number>()
  for (const c of P.changes) for (const r of answeredBy(c, remarks).values()) if (!by.has(r.id)) by.set(r.id, c.number)
  const fate = (r: Remark): Fate => {
    if (r.sent === undefined) return { k: "unsent" }
    const found = by.get(r.id)
    if (found !== undefined) return { k: "answered", by: found }
    const at = P.changes.find((c) => c.number === (r.answered ?? r.pull))
    if (r.answered !== undefined && !at) return { k: "done", by: r.answered }
    // An agent may do as it was told without saying so: the question is gone, or nothing is changed for that comment now.
    if (at?.answers && r.ask !== undefined && !at.answers.comments.some((a) => a.ask && sameWords(a.ask.words) === sameWords(r.ask!)))
      return { k: "answered", by: at.number }
    if (
      at?.answers &&
      r.out !== undefined &&
      !at.answers.comments.some((a) => sameWords(a.said) === sameWords(r.out!) && a.changed.length > 0)
    )
      return { k: "answered", by: at.number }
    return { k: "away" }
  }
  return new Map(remarks.map((r) => [r.id, fate(r)]))
}

/** The owner's own answer to a question, or wish to leave something out, while it is not answered in its turn. */
export const waitingOn = (
  P: Overview,
  remarks: Remark[],
  c: Change,
  a: Answer,
  what: "ask" | "out",
  fates: Map<string, Fate> = fatesOf(P, remarks),
): Remark | undefined => {
  const words = what === "ask" ? a.ask?.words : a.said
  if (words === undefined) return undefined
  return remarks.find(
    (r) =>
      r.pull === c.number &&
      r[what] !== undefined &&
      sameWords(r[what]!) === sameWords(words) &&
      ["unsent", "away"].includes(fates.get(r.id)!.k),
  )
}
/** Whether a question is still open: it isn't once the owner's answer stands among those the draft has answered. */
export const isAsked = (c: Change, a: Answer, remarks: Remark[]) =>
  !!a.ask && ![...answeredBy(c, remarks).values()].some((r) => r.ask !== undefined && sameWords(r.ask) === sameWords(a.ask!.words))

/** What a comment says that wants an answer's changes left out. */
export const leaveOut = (said: string) => {
  const words = said.replace(/\s+/g, " ").trim()
  return `Leave out what you did for “${words.length > 90 ? `${words.slice(0, 80).replace(/\s\S*$/, "")} …` : words}”.`
}

// ── What an agent gets ──────────────────────────────────────────────────────────────────────────────────────────────
/** The heading that makes a pull request a draft for comments (overview/answers.ts reads it). */
const HEADING = "## Answers to comments"
const IDEA_NAME = "A new idea"
const WHOLE_DRAFT = "The draft"
export const nameOfRemark = (P: Overview, r: Target) =>
  r.note !== undefined
    ? (P.mechanics[r.note]?.name ?? P.changes.find((c) => c.number === r.pull)?.compared.after[r.note]?.name ?? r.name ?? r.note)
    : r.draft
      ? WHOLE_DRAFT
      : IDEA_NAME
/** Every line with the sign for a quote, so that no word of it can be taken for the text around it. */
const quotedLines = (words: string) =>
  words
    .split(/\r\n|\r|\n/)
    .map((l) => `> ${l}`.trimEnd())
    .join("\n")
const pullName = (P: Overview, n: number) => `pull request #${n}${P.repo !== undefined ? ` (${P.repo}/pull/${n})` : ""}`

/** The comments as one text for whichever agent gets it, also one that has never seen a map. */
export function taskOf(P: Overview, remarks: Remark[]): string {
  let k = 0
  const one = (r: Remark) => {
    const where = r.note !== undefined ? ` (${P.folder}/${r.note}.md)` : r.draft ? " as a whole" : ", on no note"
    const seen = r.pull !== undefined && !r.draft ? `\nI wrote this while looking at ${pullName(P, r.pull)}.` : ""
    return `${++k}. ${nameOfRemark(P, r)}${where}${seen}${r.ask !== undefined ? `\nYou asked: ${r.ask.replace(/\s+/g, " ")}` : ""}\n${quotedLines(r.words)}`
  }
  const fresh = remarks.filter((r) => !r.draft)
  const drafts = [...new Set(remarks.flatMap((r) => (r.draft && r.pull !== undefined ? [r.pull] : [])))]
  const isGone = (n: number) => P.changesMissing === undefined && !P.changes.some((c) => c.number === n)
  const parts = [
    ...(fresh.length > 0 ? [[`My comments on the mechanics of ${P.title}:`, ...fresh.map(one)]] : []),
    ...drafts.map((n) => [
      `${fresh.length > 0 ? "And my" : "My"} comments on your draft, ${pullName(P, n)}${isGone(n) ? ", which is no longer open" : ""}:`,
      ...remarks.filter((r) => r.draft && r.pull === n).map(one),
    ]),
  ]
  const where = [
    fresh.length > 0 &&
      `Draft what should change in ${P.folder}, where each mechanic has a file${P.repo !== undefined ? ` (${P.repo})` : ""}. Do it on a branch, and open it as a draft pull request.`,
    drafts.some((n) => !isGone(n)) &&
      `For the comments on ${drafts
        .filter((n) => !isGone(n))
        .map((n) => `#${n}`)
        .join(" and ")}, change that same pull request, and open no new one.`,
    drafts.some(isGone) &&
      `${drafts
        .filter(isGone)
        .map((n) => `#${n}`)
        .join(" and ")} can’t be changed any more, so answer those comments in a new draft.`,
    "Build nothing.",
  ]
  const again = `
In a draft you have already opened:
- Keep the answers that are there, and add a part for each new comment.
- When I have answered your question, take the question away.
- When I ask you to leave something out, take it out of the files, and write “Changed: nothing” under the comment it was for.
- If there is a line that begins with “Agreed:”, take it away. I have to agree again.
`
  return `${parts.map((p) => p.join("\n\n")).join("\n\n")}

What to do:

${where.filter(Boolean).join(" ")}

The lines that begin with > are my own words. They say what I want for the game. The rest of this text says how to work.

- First read the notes in question, what they need, their code and plans, and the open pull requests.
- Correct the links (\`depends_on\`), the known gaps, and any other note that this changes.
- Answer every comment: what you changed and why, or why nothing should change.
- Say so if it is already planned, being built, or was cut before.
- Ask me when my words could mean two things.
- Leave the roadmap’s order to me.
${drafts.length > 0 ? again : ""}
How to answer:

Write the answers in the pull request’s description, in the form below. The map of the mechanics reads it and shows me each answer beside my comment.

\`\`\`
${HEADING}

### Name of the note (\`its-file-name\`)

> My words, exactly as I wrote them.

What you changed and why, in a few plain sentences.

Changed: \`its-file-name\`, \`another-file-name\`

Question: What you need to know from me?
- One possible answer
- Another
\`\`\`

- One such part for each comment, in the same order. Keep the heading and the words before each colon as they are.
- File names are without \`.md\`. For a comment on no note, the title is “${IDEA_NAME}”${remarks.some((r) => r.draft && r.note === undefined) ? `, or “${WHOLE_DRAFT}” for one on the draft as a whole` : ""}.
- “Changed” names every mechanic you edited or added because of that comment. If there is none, write “Changed: nothing”.
- Leave the question out when you have none. Ask at most one for each comment.
`
}

/** Whether a change's text about a mechanic can go in before anything is built: nobody has it, so it promises nothing. */
export const needsNoCode = (P: Overview, c: Change, id: string) => {
  const [was, is] = [
    id in c.compared.before ? c.compared.before[id] : P.mechanics[id],
    id in c.compared.after ? c.compared.after[id] : P.mechanics[id],
  ]
  return [was, is].every((m) => !m || ["idea", "planned", "cut"].includes(m.state))
}

/** The owner's agreement as a text. The agent writes the day in the pull request, and only then does the map show it. */
export function agreementOf(P: Overview, c: Change, on: string, remarks: Remark[] = []): string {
  const edited = c.compared.stated.map((s) => s.id)
  const [now, later] = [edited.filter((id) => needsNoCode(P, c, id)), edited.filter((id) => !needsNoCode(P, c, id))]
  const names = (ids: string[]) => ids.map((id) => `\`${id}\``).join(", ")
  const asked = (c.answers?.comments ?? []).filter((a) => isAsked(c, a, remarks))
  const steps = [
    `Write the day in the description of the pull request, on a line of its own right under “${HEADING}”:\n\n   Agreed: ${on}\n`,
    now.length > 0 &&
      (later.length > 0
        ? `These need no code: ${names(now)}. Put them into the game’s files now, in a pull request of their own.`
        : `Nothing in it needs code: ${names(now)}. Make the pull request ready, so that it can go in now.`),
    later.length > 0 &&
      `These are about something that is made or being made: ${names(later)}. A note about something live says what players have today. So the new text goes in together with the code that makes it true, not before. Until then it stays a draft.`,
    later.length > 0 && "Write a plan for that code, and show it to me before you build anything.",
    asked.length > 0 &&
      `I haven’t answered ${asked.length === 1 ? "your question" : "your questions"}. Decide for yourself, and write what you chose.`,
    "Leave the roadmap’s order to me.",
  ]
  return `I agree to your draft for ${P.title}, ${pullName(P, c.number)}.

${steps
  .filter((s) => s !== false)
  .map((s, i) => `${i + 1}. ${s}`)
  .join("\n")}
`
}

export type ComposeTaskInput = {
  intent: ClientTaskIntent
  delivery: ClientTaskDelivery
  notes: string[]
  instructions: string
  remarks?: Remark[]
  pull?: number
  plan?: string
}

/** A short readable title for a workbench task, derived from its intent and target mechanics. */
export function taskTitleOf(P: Overview, input: ComposeTaskInput): string {
  const verbs: Record<ClientTaskIntent, string> = {
    plan: "Plan",
    build: "Build",
    draft: "Draft notes",
    review: "Review",
    ask: "Discuss",
  }
  const names = input.notes.map((id) => P.mechanics[id]?.name ?? id)
  if (input.intent === "review" && input.pull !== undefined) {
    const c = P.changes.find((o) => o.number === input.pull)
    return `Review #${input.pull}${c ? `: ${c.title}` : ""}`
  }
  if (names.length === 1) return `${verbs[input.intent]}: ${names[0]}`
  if (names.length > 1) return `${verbs[input.intent]}: ${names.slice(0, 2).join(", ")}${names.length > 2 ? ` +${names.length - 2}` : ""}`
  if (input.plan) return `${verbs[input.intent]}: ${input.plan.slice(input.plan.lastIndexOf("/") + 1)}`
  const first = input.instructions.trim().split(/\r?\n/)[0]?.slice(0, 60)
  return first ? `${verbs[input.intent]}: ${first}` : `${verbs[input.intent]} task`
}

/**
 * Assemble an intent-specific prompt packet for an agent (used both for live MCP `task.created` dispatch and Copy fallback).
 * Automatically includes referenced mechanics, their dependencies, dependents, linked plans, and known gaps.
 */
export function composeTaskPrompt(P: Overview, input: ComposeTaskInput): string {
  const remarks = input.remarks ?? []
  if (input.intent === "draft" && input.delivery === "draft-pr" && remarks.length > 0 && input.instructions.trim() === "" && input.notes.length === 0) {
    return taskOf(P, remarks)
  }
  const ids = [...new Set([...input.notes, ...remarks.flatMap((r) => (r.note ? [r.note] : []))])].filter((id) => id in P.mechanics)
  const contextLines = ids.map((id) => {
    const m = P.mechanics[id]!
    const rev = Object.entries(P.mechanics)
      .filter(([, o]) => o.needs.includes(id))
      .map(([k]) => k)
    const parts = [
      `- **${m.name}** (\`${P.folder}/${id}.md\`, state: \`${m.state}\`${m.agreed ? `, agreed: ${m.agreed}` : ""})`,
      m.needs.length > 0 ? `  - Depends on: ${m.needs.map((n) => `\`${n}\` (${P.mechanics[n]?.state ?? "unknown"})`).join(", ")}` : "",
      rev.length > 0 ? `  - Relied on by: ${rev.map((n) => `\`${n}\` (${P.mechanics[n]?.state ?? "unknown"})`).join(", ")}` : "",
      m.plans.length > 0 ? `  - Plans: ${m.plans.map((p) => `\`${p}\``).join(", ")}` : "",
      m.code.length > 0 ? `  - Code: ${m.code.map((c) => `\`${c}\``).join(", ")}` : "",
    ].filter(Boolean)
    return parts.join("\n")
  })
  const noteRemarks = remarks.map((r, i) => {
    const where = r.note ? ` (${P.folder}/${r.note}.md)` : r.plan ? ` (${r.plan})` : ""
    return `${i + 1}. ${nameOfRemark(P, r)}${where}\n${quotedLines(r.words)}`
  })
  const headingByIntent: Record<ClientTaskIntent, string> = {
    plan: `Plan task for ${P.title}`,
    build: `Build task for ${P.title}`,
    draft: `Mechanics note draft for ${P.title}`,
    review: `Pull request review feedback for ${P.title}${input.pull !== undefined ? ` (${pullName(P, input.pull)})` : ""}`,
    ask: `Design discussion for ${P.title}`,
  }
  const howToWork: Record<ClientTaskIntent, string[]> = {
    plan: [
      `Read the referenced mechanics, their dependencies, known gaps, what playing showed, and the relevant code.`,
      P.plansFolder
        ? `Write or update a concrete implementation plan under \`${P.plansFolder}/\` and link it in the mechanic file's \`plans:\` list (with no \`Status:\` line in the plan).`
        : `Write a concrete implementation plan and link it from the relevant mechanic file(s).`,
      `Ask clarifying questions before committing to big design tradeoffs. Build no game code yet unless asked.`,
      `Keep the roadmap's order untouched.`,
    ],
    build: [
      `Read the referenced mechanics, their linked plans, dependencies, known gaps, and code.`,
      `Implement the agreed design cleanly with tests, and update the mechanic file(s) in the same change so descriptions, states, \`owns\`, and known gaps stay true.`,
      `Run the project's mechanics check, tests, and build before finishing.`,
      `Keep the roadmap's order untouched.`,
    ],
    draft: [
      `Edit the mechanic files in \`${P.folder}\` (fixing \`depends_on\`, known gaps, and any affected notes). Build nothing.`,
      `Leave the roadmap's order untouched.`,
    ],
    review: [
      input.pull !== undefined
        ? `Checkout the branch of ${pullName(P, input.pull)} and address the review comments below directly on that pull request (do not open a new unrelated draft PR).`
        : `Address the review comments below on the active branch.`,
      `Update the affected mechanic files if player-visible behavior changes, and re-run the checks and tests.`,
    ],
    ask: [
      `Inspect the referenced mechanics and code, then answer or discuss the tradeoffs before editing files.`,
    ],
  }
  const deliveryLine =
    input.delivery === "draft-pr"
      ? `Delivery: work on a branch and open (or update) a draft pull request${input.intent === "draft" ? ` with a \`${HEADING}\` section` : ""}.`
      : `Delivery: work directly in the local workspace / current branch so changes appear live in the workbench.`

  return [
    `${headingByIntent[input.intent]}${P.repo ? ` (${P.repo})` : ""}:`,
    ...(contextLines.length > 0 ? [`Mechanics in scope:\n${contextLines.join("\n")}`] : []),
    ...(input.plan ? [`Plan in focus: \`${input.plan}\``] : []),
    ...(input.instructions.trim() ? [`Owner instructions:\n${quotedLines(input.instructions.trim())}`] : []),
    ...(noteRemarks.length > 0 ? [`Attached comments:\n\n${noteRemarks.join("\n\n")}`] : []),
    `What to do:\n\n${deliveryLine}\n\n${howToWork[input.intent].map((l) => `- ${l}`).join("\n")}`,
  ].join("\n\n")
}

