/**
 * The owner's comments: where the browser keeps them, which of them a draft has answered, and the texts an agent gets. Pure
 * but for the storage it is handed.
 */
import type { Answer, Change, Overview } from "../overview/types.ts"

/** What a comment is on: a note, or none. `pull`: the open change it was written at, which is a draft or any other. */
export type Target = {
  note?: string
  name?: string
  pull?: number
  draft?: true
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
      pull: number(v["pull"]),
      draft: v["draft"] === true ? (true as const) : undefined,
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

/** Lightweight browser-side view of workbench tasks (types are erased by html.ts). */
export type TaskIntentView = "draft" | "plan" | "build" | "review" | "ask"
export type TaskDeliveryView = "direct" | "draft-pr"
export type TaskStatusView = "queued" | "working" | "waiting_for_human" | "done" | "cancelled"
export type TaskQuestionView = {
  id: string
  note?: string
  question: string
  options: string[]
  createdAt: string
  answer?: string
  answeredAt?: string
}
export type TaskUpdateView = {
  at: string
  by: "human" | "agent"
  kind: string
  message: string
  changed?: string[]
  pull?: number
  branch?: string
}
export type TaskView = {
  id: string
  intent: TaskIntentView
  delivery: TaskDeliveryView
  title: string
  notes: string[]
  pull?: number
  remarkIds?: string[]
  prompt: string
  status: TaskStatusView
  createdAt: string
  updatedAt: string
  agent?: string
  summary?: string
  branch?: string
  pr?: number
  changed?: string[]
  agreedAt?: string
  agreementPending?: boolean
  questions: TaskQuestionView[]
  updates: TaskUpdateView[]
}

/** Draft notes and plans default to Draft PR (preserving review-before-agree); direct work stays selectable. */
export const defaultTaskDelivery = (intent: TaskIntentView): TaskDeliveryView =>
  intent === "draft" || intent === "plan" ? "draft-pr" : "direct"

/** `done`: answered by a change that is no longer open; `task` / `taskDone`: tracked by a live workbench task. */
export type Fate =
  | { k: "unsent" | "away" }
  | { k: "answered" | "done"; by: number }
  | { k: "task"; id: string; status: TaskStatusView }
  | { k: "taskDone"; id: string; title: string; pr?: number }
/** What has become of each comment, by its id. */
export function fatesOf(P: Overview, remarks: Remark[], tasks?: TaskView[]): Map<string, Fate> {
  const by = new Map<string, number>()
  for (const c of P.changes) for (const r of answeredBy(c, remarks).values()) if (!by.has(r.id)) by.set(r.id, c.number)
  const byRemark = new Map<string, TaskView>()
  if (tasks) {
    // Tasks arrive newest first; first match is the latest task for a given remark id.
    for (const t of tasks) for (const rid of t.remarkIds ?? []) if (!byRemark.has(rid)) byRemark.set(rid, t)
  }
  const fate = (r: Remark): Fate => {
    if (r.sent === undefined) return { k: "unsent" }
    const found = by.get(r.id)
    if (found !== undefined) return { k: "answered", by: found }
    const linked = byRemark.get(r.id)
    if (linked) {
      if (linked.status === "cancelled") return { k: "unsent" }
      if (linked.status === "done")
        return { k: "taskDone", id: linked.id, title: linked.title, ...(linked.pr !== undefined ? { pr: linked.pr } : {}) }
      return { k: "task", id: linked.id, status: linked.status }
    }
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

/** Compose a clear, game-agnostic prompt and title for any unified workbench task (comments + intent + delivery). */
export function composeWorkPrompt(
  P: Overview,
  input: {
    intent: TaskIntentView
    delivery: TaskDeliveryView
    notes: string[]
    pull?: number
    instructions: string
    remarks: Remark[]
  },
): { title: string; prompt: string; notes: string[]; items: { note?: string; name?: string; pull?: number; ask?: string; words: string }[] } {
  const { intent, delivery, pull, remarks } = input
  const instructions = input.instructions.trim()
  const notes = [...new Set([...input.notes, ...remarks.flatMap((r) => (r.note !== undefined ? [r.note] : []))])].filter(Boolean)
  const items = remarks.map((r) => ({
    ...(r.note !== undefined ? { note: r.note } : {}),
    ...(r.name !== undefined ? { name: r.name } : {}),
    ...(r.pull !== undefined ? { pull: r.pull } : {}),
    ...(r.ask !== undefined ? { ask: r.ask } : {}),
    words: r.words,
  }))
  const noteNames = notes.map((id) => P.mechanics[id]?.name ?? id)
  const intentTitle: Record<TaskIntentView, string> = {
    draft: "Draft notes",
    plan: "Plan",
    build: "Build",
    review: "Review PR",
    ask: "Discuss",
  }
  const title =
    intent === "review" && pull !== undefined
      ? `Review PR #${pull}`
      : noteNames.length > 0
        ? `${intentTitle[intent]}: ${noteNames.slice(0, 3).join(", ")}${noteNames.length > 3 ? ` +${noteNames.length - 3}` : ""}`
        : instructions
          ? `${intentTitle[intent]}: ${instructions.split(/\r?\n/)[0]!.slice(0, 60)}`
          : remarks.length > 0
            ? `${intentTitle[intent]} (${remarks.length} ${remarks.length === 1 ? "comment" : "comments"})`
            : `${intentTitle[intent]} task`

  if (intent === "draft" && delivery === "draft-pr" && remarks.length > 0) {
    const base = taskOf(P, remarks)
    const commentedNotes = new Set(remarks.flatMap((r) => (r.note !== undefined ? [r.note] : [])))
    const extraNotes = input.notes.filter((id) => id && !commentedNotes.has(id))
    const extraNotesBlock =
      extraNotes.length > 0
        ? `\nAlso consider these related mechanics:\n${extraNotes
            .map((id) => {
              const m = P.mechanics[id]
              return `- ${m?.name ?? id} (${P.folder}/${id}.md${m ? `, state: ${m.state}` : ""})`
            })
            .join("\n")}\n`
        : ""
    const extra = instructions ? `\nAdditional instructions:\n${quotedLines(instructions)}\n` : ""
    const workbenchFooter =
      "\nWorkbench steps:\n- Run `check_mechanics` before opening or updating the draft pull request.\n- Ask clarifying questions via `ask_question` if needed, and call `complete_task` with your summary, changed mechanic ids, and the draft pull request number (`pr`) when ready.\n"
    return { title, prompt: `${base}${extraNotesBlock}${extra}${workbenchFooter}`, notes, items }
  }

  const isReadOnly = intent === "review" || intent === "ask"
  const lines: string[] = []
  lines.push(`Project: ${P.title}${P.repo !== undefined ? ` (${P.repo})` : ""}`)
  lines.push(
    isReadOnly
      ? `Task: ${intentTitle[intent]}`
      : `Task: ${intentTitle[intent]} (delivery: ${delivery === "draft-pr" ? "open a draft pull request on a branch" : "work directly on the current branch"})`,
  )
  if (notes.length > 0) {
    lines.push("")
    lines.push("Referenced mechanics:")
    for (const id of notes) {
      const m = P.mechanics[id]
      lines.push(`- ${m?.name ?? id} (${P.folder}/${id}.md${m ? `, state: ${m.state}` : ""})`)
    }
  }
  if (pull !== undefined) {
    lines.push("")
    lines.push(`Target pull request: ${pullName(P, pull)}`)
  }
  if (remarks.length > 0) {
    lines.push("")
    lines.push("Owner comments:")
    remarks.forEach((r, i) => {
      const where = r.note !== undefined ? ` (${P.folder}/${r.note}.md)` : ""
      lines.push(`${i + 1}. ${nameOfRemark(P, r)}${where}`)
      lines.push(quotedLines(r.words))
    })
  }
  if (instructions) {
    lines.push("")
    lines.push("Owner instructions:")
    lines.push(quotedLines(instructions))
  }
  lines.push("")
  lines.push("How to work:")
  lines.push("- Read the referenced mechanic files, their dependencies (`depends_on`), and any linked plans first.")
  if (intent === "draft") {
    lines.push(`- Edit only the mechanic documentation in \`${P.folder}\`. Build nothing.`)
  } else if (intent === "plan") {
    lines.push(
      `- Write or update the plan file${P.plansFolder ? ` in \`${P.plansFolder}\`` : ""} (with no \`Status\` line), link it in the mechanic's \`plans:\`, and set \`state: planned\`. Build no code yet.`,
    )
  } else if (intent === "build") {
    lines.push("- Implement the feature or fix, update the mechanic file(s) (`state`, `code`, `owns`, `Known gaps`) in the same change, and run the project's tests and build.")
  } else if (intent === "review") {
    lines.push("- Review the pull request against the mechanics files, check for contradictions or missing player-facing descriptions, and summarize your findings.")
  } else {
    lines.push("- Answer the owner's question or explore design trade-offs concisely without editing files unless asked.")
  }
  if (!isReadOnly) {
    if (delivery === "draft-pr") {
      lines.push("- Work on a branch and open (or update) a draft pull request for review before merging.")
    } else {
      lines.push("- Apply changes directly on the current branch so the owner can inspect them in the live local map.")
    }
    lines.push("- Leave the roadmap's order to the owner.")
  }
  lines.push("- Ask concise clarifying questions via `ask_question` if anything is ambiguous.")
  if (intent === "ask") {
    lines.push("- Report your answer concisely via `complete_task`.")
  } else if (intent === "review") {
    lines.push("- Run `check_mechanics` if relevant, then report your review findings via `complete_task`.")
  } else {
    lines.push("- Run `check_mechanics` before finishing, then report your summary and changed mechanic ids via `complete_task`.")
  }

  return { title, prompt: lines.join("\n"), notes, items }
}
