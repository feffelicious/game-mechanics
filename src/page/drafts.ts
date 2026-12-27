/** What the lists and the cards say about comments: those that wait, those an agent has, and the drafts that answer them. No page. */
import type { Answer, Change, Overview } from "../overview/types.ts"
import { side } from "./map.ts"
import {
  changeOf,
  comparedOf,
  groups,
  panelOf,
  rewriteOf,
  statedAs,
  swatchOf,
  x,
  type Act,
  type Field,
  type Group,
  type Panel,
  type Parcel,
  type Row,
  type Said,
  type Shown,
  type Speech,
  type View,
} from "./panels.ts"
import {
  agreementOf,
  answeredBy,
  composeTaskPrompt,
  fatesOf,
  isAsked,
  leaveOut,
  nameOfRemark,
  needsNoCode,
  talkFrom,
  taskOf,
  waitingOn,
  type Begun,
  type ClientTask,
  type ClientTaskDelivery,
  type ClientTaskIntent,
  type ClientTaskStatus,
  type Fate,
  type Remark,
  type Target,
} from "./talk.ts"
import { bits, day, hasGap, listed, planName, some, type Go } from "./words.ts"

const NO_SPEECH: Speech = { talk: talkFrom(null), kept: true, writing: new Set() }
const speechOf = (s: Shown) => s.talk ?? NO_SPEECH
const inComments = (n: number) => some(n, "comment", "comments")
export const parcelKey = (what: Parcel) => JSON.stringify(what)
/** Comments and agreements as a JSON backup tagged with the project so another project can't import it by mistake. */
export const backupOf = (P: Overview, talk: Speech["talk"]) =>
  JSON.stringify({ project: P.project, title: P.title, remarks: talk.remarks, agreed: talk.agreed }, null, 2)

/** What was asked for, as the text an agent gets. */
export function parcelText(P: Overview, talk: Speech["talk"], what: Parcel, today: string): string {
  if ("ids" in what)
    return taskOf(
      P,
      talk.remarks.filter((r) => what.ids.includes(r.id)),
    )
  const c = P.changes.find((o) => o.number === what.agree)
  return c ? agreementOf(P, c, talk.agreed[what.agree] ?? today, talk.remarks) : ""
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export const fieldKey = (to: Target) =>
  to.ask !== undefined
    ? `ask:${to.pull}:${to.ask}`
    : `${to.note !== undefined ? `note:${to.note}` : "none"}${to.draft ? `@${to.pull}` : ""}`
export const editKey = (id: string) => `edit:${id}`
/** What a comment written now is on. On a draft, both of its sides are the draft. */
export function targetOf(s: Shown, id?: string): Target {
  const c = changeOf(s.P, s.pair)
  return {
    ...(id !== undefined ? { note: id, name: s.g.M[id]!.name } : {}),
    ...(c ? { pull: c.number, ...(c.answers ? { draft: true as const } : {}) } : {}),
  }
}
const fieldOf = (s: Shown, to: Target, label: string, more: Partial<Field> = {}): Field => {
  const key = more.key ?? fieldKey(to)
  return { key, to, words: speechOf(s).talk.begun[key]?.words ?? "", label, button: "Add", ...more }
}
/** The field at the foot of a card. */
export const cardField = (s: Shown, id: string): Field => {
  const to = targetOf(s, id)
  return fieldOf(s, to, to.draft ? "Comment on the draft" : "Say what you want changed")
}

// ── The bubbles ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** The owner's comments that no draft has answered yet. */
export function waiting(s: Shown, fates: Map<string, Fate> = fatesOf(s.P, speechOf(s).talk.remarks)): { unsent: Remark[]; away: Remark[] } {
  const { talk } = speechOf(s)
  const those = (k: string) => talk.remarks.filter((r) => fates.get(r.id)!.k === k)
  return { unsent: those("unsent"), away: those("away") }
}
/** How many comments there are on a note, for the small number on it. */
export function countsOf(s: Shown, fates?: Map<string, Fate>): Map<string, number> {
  const out = new Map<string, number>()
  const add = (id?: string) => id !== undefined && out.set(id, (out.get(id) ?? 0) + 1)
  const c = changeOf(s.P, s.pair)
  const { unsent, away } = waiting(s, fates)
  if (s.after) for (const a of c?.answers?.comments ?? []) add(a.note)
  for (const r of [...unsent, ...away]) if (!c?.answers || (r.draft && r.pull === c.number)) add(r.note)
  return out
}

const isEdited = (s: Shown, r: Remark) => speechOf(s).writing.has(editKey(r.id)) || !!speechOf(s).talk.begun[editKey(r.id)]
function saidBy(s: Shown, r: Remark, lead?: string): Said {
  const about = r.ask !== undefined ? `You were asked: ${r.ask}` : lead
  const base = { id: r.id, words: r.words, ...(about !== undefined ? { lead: about } : {}) }
  if (r.sent !== undefined) return base
  if (isEdited(s, r)) {
    const key = editKey(r.id)
    const words = speechOf(s).talk.begun[key]?.words ?? (speechOf(s).writing.has(key) ? "" : r.words)
    return { ...base, field: fieldOf(s, r, "Change your comment", { key, words, edit: r.id, button: "Save", closes: true }) }
  }
  const acts: Act[] = [
    ...(r.out === undefined ? [{ words: "Change", deed: { do: "edit" as const, id: r.id } }] : []),
    { words: "Remove", deed: { do: "remove", id: r.id } },
  ]
  return { ...base, acts }
}
/** Which note a comment is on, with the way to it where there is one. */
const headed = (s: Shown, r: Target): Pick<Group, "title" | "go"> => ({
  title: nameOfRemark(s.P, r),
  ...(r.note !== undefined && s.g.M[r.note] ? { go: { mech: r.note } } : {}),
})

/** The button that copies, the text it copies, and what to do when the browser refuses. */
function copying(s: Shown, what: Parcel, words: string, today: string, more: { title?: string; end?: string } = {}): Group[] {
  const { copied, talk } = speechOf(s)
  const isRefused = copied?.what === parcelKey(what) && !copied.ok
  return [
    {
      ...(more.title !== undefined ? { title: more.title } : {}),
      main: { words, deed: { do: "copy", what } },
      ...(isRefused
        ? {
            end: "This browser wouldn’t copy it. Select the text below and copy it yourself.",
            acts: [{ words: "I copied it", deed: { do: "copied" as const, what } }],
          }
        : more.end !== undefined
          ? { end: more.end }
          : {}),
    },
    { title: "What the agent gets", fold: "task", look: "under", task: parcelText(s.P, talk, what, today) },
  ]
}
/** Those an agent has: they can be copied once more, or taken back. */
const sentAlready = (s: Shown, all: Remark[]): Act[] => {
  const ids = all.map((r) => r.id)
  const { copied } = speechOf(s)
  return [
    copied?.what === parcelKey({ ids }) && !copied.ok
      ? { words: "I copied it", deed: { do: "copied", what: { ids } } }
      : { words: copied?.what === parcelKey({ ids }) ? "Copied. Copy again" : "Copy again", deed: { do: "copy", what: { ids } } },
    { words: "Take back", deed: { do: "back", ids } },
  ]
}
const refusedAgain = (s: Shown, all: Remark[], today: string): Group[] => {
  const what = { ids: all.map((r) => r.id) }
  const { copied, talk } = speechOf(s)
  return copied?.what === parcelKey(what) && !copied.ok
    ? [
        {
          title: "What the agent gets",
          fold: "again",
          look: "under",
          text: [x("This browser wouldn’t copy it. Select the text and copy it yourself.")],
          task: parcelText(s.P, talk, what, today),
        },
      ]
    : []
}

/** Words that were typed on a note and not added, with the way back to them. Those in a field on the list itself are seen there. */
function begunOn(s: Shown, which: (b: Begun, key: string) => boolean): Group | false {
  const here = changeOf(s.P, s.pair)?.number
  const all = Object.entries(speechOf(s).talk.begun).filter(([key, b]) => b.edit === undefined && b.ask === undefined && which(b, key))
  const row = ([, b]: (typeof all)[number]): Row => {
    const isThere = !b.draft || b.pull === here
    const go: Go | undefined =
      isThere && b.note !== undefined && s.g.M[b.note]
        ? { mech: b.note }
        : b.draft && s.P.changes.some((c) => c.number === b.pull)
          ? { change: b.pull! }
          : undefined
    return { name: nameOfRemark(s.P, b), note: b.words, ...(b.draft ? { sub: `On the draft #${b.pull}` } : {}), ...(go ? { go } : {}) }
  }
  return all.length > 0 && { title: "Begun, and not added", rows: all.map(row) }
}

/** The drafts that wait for the owner. One that is agreed to waits for its agent. */
export const draftsToRead = (P: Overview) => P.changes.filter((c) => c.answers && c.answers.agreed === undefined)

// ── The list of comments ────────────────────────────────────────────────────────────────────────────────────────────
function talkPanel(s: Shown, today: string): Panel {
  const { P } = s
  const { talk, kept, copied, restored } = speechOf(s)
  const fates = fatesOf(P, talk.remarks)
  const { unsent, away } = waiting(s, fates)
  const done = talk.remarks.filter((r) => fates.get(r.id)!.k === "done")
  const drafts = P.changes.filter((c) => c.answers)
  const toRead = draftsToRead(P)
  const agreedTo = drafts.filter((c) => !toRead.includes(c))
  const draftRow = (c: Change): Row => {
    const { comments, agreed } = c.answers!
    const mine = answeredBy(c, talk.remarks).size
    const asked = asksIn(s, c, fates)
    const note = [
      `Answers ${mine > 0 && mine === comments.length ? `your ${mine === 1 ? "comment" : inComments(mine)}` : inComments(comments.length)}.`,
      agreed !== undefined ? `Agreed ${day(agreed)}.` : asked > 0 && `${some(asked, "question", "questions")} to you.`,
    ]
    return { name: c.title, note: note.filter(Boolean).join(" "), sub: `#${c.number}`, go: { change: c.number } }
  }
  const lost = begunOn(s, (b, key) => key !== "none")
  const onDraft = (r: Remark) => (r.draft ? `On the draft #${r.pull}` : undefined)
  const own = (r: Remark): Group => ({ id: r.id, ...headed(s, r), said: [saidBy(s, r, onDraft(r))] })
  const title =
    unsent.length > 0
      ? `${inComments(unsent.length)}, not sent`
      : away.length > 0
        ? `${inComments(away.length)} ${away.length === 1 ? "is" : "are"} with an agent`
        : drafts.length > 0
          ? "No comments are waiting"
          : "No comments yet"
  const meta =
    unsent.length > 0
      ? "The game’s notes don’t change. You get a draft to say yes or no to."
      : away.length === 0
        ? "Say what you want in your own words. An agent works out which notes and links it changes, and sends a draft back."
        : undefined
  const hasBackup = talk.remarks.length > 0 || Object.keys(talk.agreed).length > 0
  const backupJson = backupOf(P, talk)
  const backupCopied = copied?.what === "backup"
  return {
    title,
    ...(meta !== undefined ? { meta } : {}),
    groups: groups(
      !kept && {
        look: "bad",
        text: [x("This browser won’t keep comments for this page. They are gone when you close it, so send them first.")],
      },
      toRead.length > 0 && {
        title: toRead.length === 1 ? "A draft to read" : `${toRead.length} drafts to read`,
        rows: toRead.map(draftRow),
      },
      agreedTo.length > 0 && { title: agreedTo.length === 1 ? "An agreed draft" : "Agreed drafts", rows: agreedTo.map(draftRow) },
      ...(unsent.length > 0
        ? copying(
            s,
            { ids: unsent.map((r) => r.id) },
            "Copy as a task for an agent",
            today,
            drafts.length > 0 ? { title: "Not sent yet" } : {},
          )
        : []),
      ...unsent.map(own),
      lost,
      away.length > 0 && {
        ...(unsent.length > 0 || drafts.length > 0 ? { title: "With an agent" } : {}),
        text: [
          x(
            "The task was copied. Paste it to an agent if you haven’t. It needs some minutes to read the code, and the wall stays as it is.",
          ),
          x("The draft comes as a pull request. Make the map again then, and it is here."),
        ],
        acts: sentAlready(s, away),
      },
      ...refusedAgain(s, away, today),
      ...away.map(own),
      {
        title: "A new idea",
        text: [x("For something that is on no note yet. To comment on a note, pick it up.")],
        field: fieldOf(s, {}, "What should the game have?"),
        ...(kept ? { end: "Your comments are kept in this browser only, and not in the project." } : {}),
      },
      done.length > 0 && {
        title: `Answered earlier (${done.length})`,
        fold: "done",
        look: "under",
        text: [
          x(
            P.changesMissing !== undefined
              ? "Their pull requests aren’t among those shown here."
              : "Their pull requests are no longer open.",
          ),
        ],
        ...(done.length > 1 ? { acts: [{ words: "Clear all", deed: { do: "clear" as const, ids: done.map((r) => r.id) } }] } : {}),
        said: done.map((r) => ({
          lead: `${nameOfRemark(P, r)}, in #${r.answered}`,
          words: r.words,
          acts: [{ words: "Remove", deed: { do: "remove" as const, id: r.id } }],
        })),
      },
      {
        title: "Back up or restore comments",
        fold: "backup",
        look: "under",
        text: [x("Includes your comments and agreements, not unfinished text in open fields.")],
        ...(hasBackup
          ? {
              acts: [
                {
                  words: backupCopied ? (copied.ok ? "Copied" : "Couldn’t copy — select below") : "Copy backup",
                  deed: { do: "copyBackup" as const },
                },
              ],
              task: backupJson,
            }
          : {}),
        field: {
          key: "restore",
          to: {},
          words: speechOf(s).restoreWords ?? "",
          label: "Paste a backup to restore",
          button: "Restore",
        },
        ...(restored !== undefined ? { end: restored } : {}),
      },
    ),
  }
}

// ── A draft ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** How many questions still wait for the owner to say something. */
const asksIn = (s: Shown, c: Change, fates?: Map<string, Fate>) => {
  const { remarks } = speechOf(s).talk
  const all = fates ?? fatesOf(s.P, remarks)
  return c.answers!.comments.filter((a) => isAsked(c, a, remarks) && !waitingOn(s.P, remarks, c, a, "ask", all)).length
}
/** What the agent asks, and what the owner has answered. */
function question(s: Shown, c: Change, a: Answer, fates?: Map<string, Fate>): Group | false {
  const { talk, writing } = speechOf(s)
  if (!isAsked(c, a, talk.remarks) || c.answers!.agreed !== undefined) return false
  const ask = a.ask!.words
  const id = `question ${c.answers!.comments.indexOf(a)}`
  const mine = waitingOn(s.P, talk.remarks, c, a, "ask", fates)
  if (mine?.sent !== undefined) return { id, look: "own", title: ask, said: [{ lead: "Your answer is with the agent", words: mine.words }] }
  const to: Target = {
    ...(a.note !== undefined ? { note: a.note, name: a.title } : {}),
    pull: c.number,
    draft: true,
    ask,
  }
  const key = fieldKey(to)
  const isOther = !!mine && !a.ask!.options.includes(mine.words)
  // One of the answers takes the place of words that were begun. They are kept, and "Something else" has them.
  const isOpen = writing.has(key) || (!mine && (a.ask!.options.length === 0 || !!talk.begun[key]))
  return {
    id,
    look: "own",
    title: ask,
    acts: [
      ...a.ask!.options.map((words): Act => ({ words, on: mine?.words === words, deed: { do: "say", to, words } })),
      ...(isOpen || isOther ? [] : [{ words: "Something else", deed: { do: "write" as const, key } }]),
    ],
    ...(isOther ? { said: [saidBy(s, mine, "Your answer")].map((q) => ({ ...q, lead: "Your answer, not sent yet" })) } : {}),
    ...(isOpen && !isOther ? { field: fieldOf(s, to, "Your answer", { closes: a.ask!.options.length > 0 }) } : {}),
    ...(mine ? { end: "Your answer waits to be sent." } : {}),
  }
}

const rowIn = (s: Shown, c: Change, id: string): Row => {
  const { P } = s
  const D = c.compared
  const to = side(P, D.after)
  const both = { ...side(P, D.before), ...to }
  const stated = D.stated.find((t) => t.id === id)
  const r = rewriteOf(P, D, id)
  const links = r
    ? [
        r.came.length > 0 && some(r.came.length, "new link", "new links"),
        r.went.length > 0 && `${some(r.went.length, "link", "links")} gone`,
      ]
    : []
  const note = stated
    ? [statedAs(stated, to).replace(/^Edited: what it needs$/, "Its links"), ...links].filter(Boolean).join(", ")
    : D.plans.includes(id)
      ? "Only its plan is edited"
      : "The pull request doesn’t change its file"
  return { name: both[id]!.name, note, swatch: swatchOf(P, both[id]!), go: { mech: id } }
}
const goesIn = (s: Shown, c: Change): Group[] => {
  const ids = c.compared.stated.map((t) => t.id)
  const [now, later] = [ids.filter((id) => needsNoCode(s.P, c, id)), ids.filter((id) => !needsNoCode(s.P, c, id))]
  const row = (id: string) => rowIn(s, c, id)
  return groups(
    now.length > 0 && { title: "Goes in at once", text: [x("Nothing is built for it yet, so it needs no code.")], rows: now.map(row) },
    later.length > 0 && {
      title: "Goes in when it is built",
      text: [x("A live note says what players have today, so these words wait for their code. Until then this stays a draft.")],
      rows: later.map(row),
    },
    later.length > 0 && { title: "Next", text: [x("An agent plans it, and you see the plan before anything is built.")] },
  )
}

/** The comments on a draft that wait, or else the way to agree to it. */
function deciding(s: Shown, c: Change, today: string, fates: Map<string, Fate>): Group[] {
  const { talk, copied } = speechOf(s)
  const { unsent, away } = waiting(s, fates)
  const here = (r: Remark) => !!r.draft && r.pull === c.number
  const [mine, sent] = [unsent.filter(here), away.filter(here)]
  const { agreed, comments } = c.answers!
  const named = (r: Remark) => saidBy(s, r, nameOfRemark(s.P, r))
  const asWas = (all: Remark[]): Group[] =>
    all.length > 0
      ? [
          {
            title: `${inComments(all.length)} with the agent`,
            text: [x("When it has answered, the same pull request has changed. Make the map again then.")],
            said: all.map(named),
            acts: sentAlready(s, all),
          },
          ...refusedAgain(s, all, today),
        ]
      : []
  if (mine.length > 0) {
    const [button, text] = copying(s, { ids: mine.map((r) => r.id) }, `Copy ${inComments(mine.length)} for the agent`, today, {
      title: "Not sent yet",
    })
    return [button!, text!, { look: "under", said: mine.map(named) }, ...asWas(sent)]
  }
  if (sent.length > 0) return asWas(sent)
  if (agreed !== undefined) return goesIn(s, c)
  if (c.compared.stated.length === 0) return [{ text: [x("It changes no note, so there is nothing to agree to.")] }]
  const what = { agree: c.number }
  const on = talk.agreed[c.number]
  if (on !== undefined) {
    const isRefused = copied?.what === parcelKey(what) && !copied.ok
    return [
      {
        title: "Your agreement is copied",
        text: [
          x(
            "Paste it to the agent, which writes it in the pull request. When you make the map again after that, it shows the draft as agreed.",
          ),
        ],
        ...(isRefused ? { end: "This browser wouldn’t copy it. Select the text below and copy it yourself." } : {}),
        acts: [
          isRefused
            ? { words: "I copied it", deed: { do: "copied", what } }
            : { words: copied?.what === parcelKey(what) ? "Copied. Copy again" : "Copy again", deed: { do: "copy", what } },
          { words: "I don’t agree after all", deed: { do: "disagree", change: c.number } },
        ],
      },
      { title: "What the agent gets", fold: "task", look: "under", task: parcelText(s.P, talk, what, today) },
      ...goesIn(s, c),
    ]
  }
  const asked = asksIn(s, c, fates)
  const open = asked > 0 ? `${asked === 1 ? "One question is" : `${asked} questions are`} open. Without an answer the agent decides. ` : ""
  return copying(s, what, "Agree to this draft", today, { end: `${open}To change something, comment on its note.` })
}

/** A draft's list: every comment with its answer, and then what any change says. */
function draftPanel(s: Shown, c: Change, today: string): Panel {
  const { P } = s
  const { talk } = speechOf(s)
  const fates = fatesOf(P, talk.remarks)
  const { agreed, comments, text } = c.answers!
  const mine = answeredBy(c, talk.remarks)
  const isAllMine = comments.length > 0 && mine.size === comments.length
  const W = (t: string) => bits(P, t, [], s.g.M)
  const answered = comments.flatMap((a, i): Group[] => {
    const wantsOut = waitingOn(P, talk.remarks, c, a, "out", fates)
    const canLeave = a.changed.length > 0 && a.said !== "" && agreed === undefined && !wantsOut
    const known = a.changed.filter((id) => s.g.M[id])
    const q = question(s, c, a, fates)
    return groups(
      {
        id: `answer ${i}`,
        look: "ruled",
        title: a.title || "A new idea",
        ...(a.note !== undefined && s.g.M[a.note] ? { go: { mech: a.note } } : {}),
        ...(a.said !== "" ? { said: [{ words: a.said, ...(isAllMine ? {} : { lead: mine.has(i) ? "You wrote" : "The comment" }) }] } : {}),
        text: a.text.map(W),
        points: a.points.map(W),
        rows: known.map((id) => rowIn(s, c, id)),
      },
      q,
      wantsOut
        ? {
            look: "under",
            end: `Leaving this out ${wantsOut.sent !== undefined ? "is with the agent" : "waits to be sent"}. The wall shows the draft as it is.`,
          }
        : canLeave && {
            look: "under",
            acts: [
              {
                words: "Leave this out",
                deed: {
                  do: "say",
                  to: { ...(a.note !== undefined ? { note: a.note, name: a.title } : {}), pull: c.number, draft: true, out: a.said },
                  words: leaveOut(a.said),
                },
              },
            ],
          },
    )
  })
  const D = c.compared
  const [added, removed] = (["added", "removed"] as const).map((how) => D.stated.filter((t) => t.how === how).length) as [number, number]
  const edited = D.stated.length - added - removed
  const does = [
    edited > 0 && `edits ${some(edited, "note", "notes")}`,
    added > 0 && `adds ${edited > 0 ? (added === 1 ? "one" : added) : some(added, "note", "notes")}`,
    removed > 0 && `removes ${edited + added > 0 ? (removed === 1 ? "one" : removed) : some(removed, "note", "notes")}`,
  ].filter((w) => w !== false)
  const whose = isAllMine ? (comments.length === 1 ? "your comment" : `your ${inComments(comments.length)}`) : inComments(comments.length)
  const lead = {
    title:
      comments.length === 0 ? c.title : agreed !== undefined ? `Agreed ${day(agreed)}: the draft for ${whose}` : `A draft for ${whose}`,
    meta: `It ${does.length > 0 ? listed(does) : "changes no note"}. ${D.files === 0 ? "Nothing in the game has changed. " : ""}${comments.length > 0 ? `${isAllMine ? "Your words are" : "The comments are"} in the bubbles, the agent’s answers under them.${agreed === undefined ? " What to do next is under the last one." : ""}` : ""}`.trim(),
    groups: groups(
      ...answered,
      text.length > 0 && { look: "ruled", title: "More from the agent", text: text.map(W) },
      comments.length > 0 &&
        agreed === undefined && {
          look: "ruled",
          title: "The draft as a whole",
          text: [x("For what is on none of its notes.")],
          field: fieldOf(s, targetOf(s), "Comment on the draft"),
        },
      begunOn(s, (b) => !!b.draft && b.pull === c.number && b.note !== undefined),
      // Under all there is to read, so that nobody agrees to what they haven't seen.
      ...deciding(s, c, today, fates).map((q, i): Group => (i === 0 ? { look: "ruled", id: "next", ...q } : q)),
    ),
    covered: new Set(comments.flatMap((a) => a.changed)),
  }
  return panelOf({ ...s, lead }, { k: "cmp" })
}

// ── A note's card ───────────────────────────────────────────────────────────────────────────────────────────────────
function cardPanel(s: Shown, id: string): Panel {
  const { P, g } = s
  const { talk } = speechOf(s)
  const fates = fatesOf(P, talk.remarks)
  const p = panelOf(s, { k: "mech", id })
  if (!g.M[id] || g.M[id].gone) return p
  const c = changeOf(P, s.pair)
  const { unsent, away } = waiting(s, fates)
  const isHere = (r: Remark) => r.note === id && (!c?.answers || (!!r.draft && r.pull === c.number))
  const about = (r: Remark) => (r.draft && !c?.answers ? `On the draft #${r.pull}` : undefined)
  const [mine, sent] = [unsent.filter(isHere), away.filter(isHere)]
  const own = groups(
    mine.length > 0 && {
      look: "own",
      title: `Your ${mine.length === 1 ? "comment" : "comments"}, not sent yet`,
      said: mine.map((r) => saidBy(s, r, about(r))),
      more: { words: "All your comments", go: c?.answers ? { change: c.number } : { talk: true } },
    },
    sent.length > 0 && {
      look: "own",
      title: `Your ${sent.length === 1 ? "comment" : "comments"}, with ${c?.answers ? "the" : "an"} agent`,
      said: sent.map((r) => saidBy(s, r, about(r))),
    },
  )
  const cardWork = cardWorkGroup(s, id)
  if (!c?.answers || !s.after) return { ...p, groups: [...p.groups, ...own, ...(cardWork ? [cardWork] : [])] }

  const byMe = answeredBy(c, talk.remarks)
  const all = c.answers.comments.map((a, i) => ({ a, whose: byMe.has(i) ? "You wrote" : "The comment" }))
  // On the note itself, or on no note at all: its words belong here. Else only which note they are on.
  const direct = all.filter(({ a }) => a.note === id || (a.note === undefined && a.changed.includes(id)))
  const because = all.filter(({ a }) => a.note !== undefined && a.note !== id && a.changed.includes(id) && g.M[a.note])
  if (direct.length + because.length === 0) return { ...p, groups: [...p.groups, ...own, ...(cardWork ? [cardWork] : [])] }
  const answer = ({ a }: (typeof all)[number]): Group[] =>
    groups(
      a.text.length + a.points.length > 0 && {
        look: "own",
        title: "The agent’s answer",
        text: a.text.map((t) => bits(P, t, [], g.M)),
        points: a.points.map((t) => bits(P, t, [], g.M)),
      },
      question(s, c, a, fates),
    )
  const [one, ...others] = direct
  const [happened, file, rest] = [
    p.groups.filter((q) => q.part === "happened"),
    p.groups.filter((q) => q.part === "file"),
    p.groups.filter((q) => q.part === undefined),
  ]
  const links = [...new Set(because.map(({ a }) => a.note!))]
  const why: Group | false = links.length > 0 && {
    look: "own",
    ...(one ? {} : { title: "No comment is on this one" }),
    text: [
      [
        ...x(`It ${one ? "also " : ""}changed because of ${because.length === 1 ? "the comment" : "the comments"} on `),
        ...links.flatMap((n, k) => [...(k > 0 ? x(k === links.length - 1 ? " and " : ", ") : []), { k: g.M[n]!.name, go: { mech: n } }]),
        ...x("."),
      ],
    ],
  }
  return {
    ...p,
    groups: groups(
      one && {
        look: "under",
        said: [{ words: one.a.said, lead: one.whose }].filter((q) => q.words !== ""),
        ...(others.length > 0
          ? { end: `And ${some(others.length, "more comment", "more comments")}, with the answers under the text` }
          : {}),
      },
      !one && why,
      ...file,
      ...(one ? answer(one) : []),
      ...others.flatMap((o) => [{ look: "own" as const, said: [{ words: o.a.said, lead: o.whose }] }, ...answer(o)]),
      !!one && why,
      ...happened,
      ...rest,
      ...own,
      cardWork,
    ),
  }
}

function cardWorkGroup(s: Shown, id: string): Group | false {
  const { work, g, P, pair } = s
  if (!work) return false
  const m = g.M[id]
  if (!m || m.gone) return false
  const isPicked = work.picked.has(id)
  const D = comparedOf(P, pair)
  const editedPlans = m.plans.filter((p) => !!D?.planDiffs?.[p])
  const acts: Act[] = [
    { words: "Plan", deed: { do: "quickTask", intent: "plan", id } },
    ...(["planned", "building", "off"].includes(m.state)
      ? [{ words: "Build", deed: { do: "quickTask" as const, intent: "build" as const, id } }]
      : hasGap(m)
        ? [{ words: "Fix gaps", deed: { do: "quickTask" as const, intent: "build" as const, id } }]
        : []),
    { words: isPicked ? "✓ In task" : "+ Add to task", on: isPicked, deed: { do: "togglePick", id } },
    ...(work.live
      ? [
          m.agreed !== undefined
            ? { words: "Clear agreed", deed: { do: "setAgreed" as const, id, date: null } }
            : { words: "Mark agreed today", deed: { do: "setAgreed" as const, id, date: "today" } },
        ]
      : []),
  ]
  const rows: Row[] = editedPlans.map((p) => ({
    name: `Read plan diff: ${planName(p)}`,
    go: { plan: p },
  }))
  return {
    look: "own",
    title: "Workbench",
    acts,
    ...(rows.length > 0 ? { rows } : {}),
  }
}

// ── Workbench panel (live agent tasks + intent-based task composer + safe owner tools) ─────────────────────────────
const WORK_INTENTS: [ClientTaskIntent, string][] = [
  ["plan", "Plan"],
  ["build", "Build"],
  ["draft", "Draft notes"],
  ["review", "Review PR"],
  ["ask", "Discuss"],
]

const WORK_DELIVERIES: [ClientTaskDelivery, string][] = [
  ["direct", "Work directly"],
  ["draft-pr", "Draft PR"],
]

const WORK_STATUS_LABEL: Record<ClientTaskStatus, string> = {
  queued: "Queued",
  working: "Agent working",
  waiting_for_human: "Needs your answer",
  done: "Done",
  cancelled: "Cancelled",
}

/** Count active tasks and open agent questions for the Workbench tab badge. */
export function workbenchBadge(tasks: ClientTask[]): { active: number; waiting: number } {
  const active = tasks.filter((t) => ["queued", "working", "waiting_for_human"].includes(t.status)).length
  const waiting = tasks.reduce((n, t) => n + t.questions.filter((q) => q.answer === undefined).length, 0)
  return { active, waiting }
}

function workPanel(s: Shown): Panel {
  const { P, g, work } = s
  const w = work ?? {
    tasks: [],
    picked: new Set<string>(),
    intent: "plan" as ClientTaskIntent,
    delivery: "direct" as ClientTaskDelivery,
    instructions: "",
    replies: {},
    idea: { name: "", area: Object.keys(P.areas)[0] ?? "", desc: "" },
  }
  const W = (t: string) => bits(P, t, [], g.M)
  const { unsent } = waiting(s)
  const picked = [...w.picked].filter((id) => id in P.mechanics)
  const activePull = w.pull ?? (s.pair && "change" in s.pair ? s.pair.change : undefined)
  const promptText = composeTaskPrompt(P, {
    intent: w.intent,
    delivery: w.delivery,
    notes: picked,
    instructions: w.instructions,
    remarks: unsent,
    ...(activePull !== undefined ? { pull: activePull } : {}),
    ...(w.plan !== undefined ? { plan: w.plan } : {}),
  })
  const hasInput = picked.length > 0 || w.instructions.trim() !== "" || unsent.length > 0 || activePull !== undefined || w.plan !== undefined

  const activeTasks = w.tasks.filter((t) => ["queued", "working", "waiting_for_human"].includes(t.status))
  const doneTasks = w.tasks.filter((t) => ["done", "cancelled"].includes(t.status))

  const renderTask = (t: ClientTask): Group[] => {
    const openQs = t.questions.filter((q) => q.answer === undefined)
    const lastUpdate = t.updates[t.updates.length - 1]
    const metaParts = [
      WORK_STATUS_LABEL[t.status],
      t.agent && `by ${t.agent}`,
      t.branch && `branch \`${t.branch}\``,
      t.pr !== undefined && `PR #${t.pr}`,
      t.agreedAt && `Agreed ${day(t.agreedAt)}`,
    ].filter(Boolean)
    const noteRows: Row[] = [...new Set([...(t.changed ?? []), ...t.notes])]
      .filter((id) => !!g.M[id])
      .map((id) => ({
        name: g.M[id]!.name,
        note: t.changed?.includes(id) ? "Updated" : "In scope",
        swatch: swatchOf(P, g.M[id]!),
        go: { mech: id },
      }))
    const taskGroup: Group = {
      id: `task-${t.id}`,
      look: t.status === "waiting_for_human" ? "own" : "ruled",
      title: t.title,
      text: [
        W(metaParts.join(" · ")),
        ...(t.summary ? [W(t.summary)] : lastUpdate ? [W(`${lastUpdate.by === "agent" ? "Agent" : "You"}: ${lastUpdate.message}`)] : []),
      ],
      ...(noteRows.length > 0 ? { rows: noteRows } : {}),
      ...(t.status !== "cancelled" && w.live
        ? {
            acts: [
              ...(!t.agreedAt ? [{ words: "Agree", deed: { do: "agreeTask" as const, taskId: t.id } }] : []),
              ...(t.status !== "done" ? [{ words: "Cancel", deed: { do: "feedbackTask" as const, taskId: t.id, cancel: true } }] : []),
            ],
            field: {
              key: `reply:${t.id}`,
              to: {},
              words: w.replies[t.id] ?? "",
              label: "Send follow-up to agent",
              button: "Send",
            },
          }
        : {}),
    }
    const qGroups: Group[] = openQs.map((q) => ({
      id: `tq-${q.id}`,
      look: "own",
      title: `Question: ${q.question}`,
      ...(q.options.length > 0
        ? {
            acts: q.options.map((opt): Act => ({
              words: opt,
              on: false,
              deed: { do: "answerTask", taskId: t.id, questionId: q.id, answer: opt },
            })),
          }
        : {}),
      field: {
        key: `qans:${t.id}:${q.id}`,
        to: {},
        words: w.replies[`q:${q.id}`] ?? "",
        label: q.options.length > 0 ? "Or write another answer" : "Your answer",
        button: "Answer",
      },
    }))
    return [taskGroup, ...qGroups]
  }

  const pickedRows: Row[] = picked.map((id) => ({
    name: P.mechanics[id]!.name,
    note: `${P.mechanics[id]!.state} · click to inspect`,
    swatch: swatchOf(P, g.M[id]!),
    go: { mech: id },
    acts: [{ words: "×", deed: { do: "togglePick", id } }],
  }))

  const mcpUrl = w.live?.mcpUrl ?? "http://127.0.0.1:4173/mcp"
  const claudeAdd = `claude mcp add --transport http game-mechanics ${mcpUrl}`
  const claudeRun = `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1 claude`
  const stdioCmd = `npx mechanics mcp`
  const watchCmd = `npx mechanics watch`

  const title = w.live
    ? activeTasks.length > 0
      ? `Workbench (${activeTasks.length} active)`
      : "Workbench"
    : "Task builder"
  const meta = w.live
    ? `Live on ${w.live.branch} · ${w.live.connected ? "Connected" : "Reconnecting…"} · MCP at ${w.live.mcpUrl}`
    : "Pick mechanics, choose an intent, and copy the assembled brief for any agent."

  return {
    title,
    meta,
    groups: groups(
      !!w.error && { look: "bad", text: [x(w.error)] },
      !!w.notice && { look: "first", text: [x(w.notice)] },
      ...activeTasks.flatMap(renderTask),
      {
        id: "composer",
        look: activeTasks.length > 0 ? "ruled" : undefined,
        title: "New task for an agent",
        text: [
          W(
            w.live
              ? "Dispatches directly to connected MCP agents (emitting a `task.created` event), or copy the brief to any chat."
              : "Pick notes from their cards or write what you want, then copy the assembled prompt.",
          ),
        ],
        acts: WORK_INTENTS.map(([intent, words]): Act => ({ words, on: w.intent === intent, deed: { do: "setIntent", intent } })),
        ...(pickedRows.length > 0 ? { rows: pickedRows } : {}),
        ...(w.plan ? { end: `Plan in focus: ${planName(w.plan)}` } : activePull !== undefined ? { end: `Reviewing PR #${activePull}` } : {}),
      },
      {
        look: "under",
        acts: [
          ...WORK_DELIVERIES.map(([delivery, words]): Act => ({ words, on: w.delivery === delivery, deed: { do: "setDelivery", delivery } })),
          ...(picked.length > 0 ? [{ words: "Clear notes", deed: { do: "clearPicked" as const } }] : []),
        ],
        field: {
          key: "work:instructions",
          to: {},
          words: w.instructions,
          label:
            w.intent === "plan"
              ? "What should this plan cover?"
              : w.intent === "build"
                ? "What should be built or fixed?"
                : w.intent === "review"
                  ? "Review notes for this PR…"
                  : "Instructions for the agent…",
          button: w.live ? "Send" : "Copy",
        },
        ...(hasInput
          ? {
              main: w.live
                ? { words: w.busy === "send" ? "Sending…" : "Send to connected agent", deed: { do: "sendTask" } }
                : { words: w.copiedKey === "task" ? "Copied prompt" : "Copy prompt for an agent", deed: { do: "copyTask" } },
            }
          : {}),
      },
      hasInput &&
        w.live && {
          look: "under",
          acts: [{ words: w.copiedKey === "task" ? "Copied prompt" : "Copy prompt instead", deed: { do: "copyTask" } }],
        },
      hasInput && {
        title: "What the agent gets",
        fold: "task",
        look: "under",
        task: promptText,
      },
      w.live && {
        id: "new-idea-box",
        title: "+ Add a new idea file",
        fold: "idea",
        look: "ruled",
        text: [W(`Creates a new \`idea\` file directly in \`${P.folder}/\`.`)],
      },
      doneTasks.length > 0 && {
        title: `Completed tasks (${doneTasks.length})`,
        fold: "doneTasks",
        look: "under",
        rows: doneTasks.slice(0, 12).map((t) => ({
          name: t.title,
          note: `${WORK_STATUS_LABEL[t.status]}${t.summary ? ` — ${t.summary}` : ""}`,
          sub: `${day(t.updatedAt)}${t.pr !== undefined ? ` · #${t.pr}` : ""}`,
        })),
      },
      w.live && {
        title: "Connect an agent (MCP & Events)",
        fold: "connect",
        look: "under",
        text: [
          W("Claude Code (HTTP + MCP Events beta): register once, then launch with events enabled and run the `watch_workbench` prompt."),
        ],
        task: `# 1. Register the live workbench MCP server\n${claudeAdd}\n\n# 2. Start Claude Code with MCP Events\n${claudeRun}\n\n# Fallback for Antigravity or stdio MCP clients:\n${stdioCmd}\n\n# Fallback NDJSON event stream (for Monitor tool / scripts):\n${watchCmd}`,
        acts: [
          { words: w.copiedKey === "claude" ? "Copied Claude setup" : "Copy Claude command", deed: { do: "copySnippet", key: "claude", text: `${claudeAdd}\n${claudeRun}` } },
          { words: w.copiedKey === "stdio" ? "Copied stdio" : "Copy stdio command", deed: { do: "copySnippet", key: "stdio", text: stdioCmd } },
        ],
      },
    ),
  }
}

/** What the page shows beside the wall or on the card, with the comments in it. */
export function panelWith(s: Shown, view: View, today: string): Panel {
  const c = changeOf(s.P, s.pair)
  if (view.k === "work") return workPanel(s)
  if (view.k === "talk") return talkPanel(s, today)
  if (view.k === "mech") return cardPanel(s, view.id)
  if (view.k === "cmp" && c?.answers && comparedOf(s.P, s.pair)) return draftPanel(s, c, today)
  return panelOf(s, view)
}
