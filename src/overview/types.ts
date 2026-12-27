/** What the page is given: everything it shows, worked out beforehand, so that it only has to draw. */
import type { State } from "../types.ts"

/** Text is markdown with its links already led to where they go: `#id` for a mechanic, else a path from the root. */
export type Section = { title: string; text: string[]; points: string[] }

/** A switch a mechanic owns. No value: it is set outside the code, so the code can't say which way it stands. */
export type Switch = { name: string; value?: string }

export type Mech = {
  name: string
  area: string
  state: State
  agreed?: string
  needs: string[]
  /** What players get. */
  text: string[]
  points: string[]
  /** Where the design documents tell more: the words, and the path. */
  design: [string, string][]
  sections: Section[]
  plans: string[]
  code: string[]
  switches: Switch[]
}

export type Stated = {
  id: string
  how: "added" | "removed" | "state" | "words"
  /** The state it had, for "state". */
  was?: State
  /** What was edited, for "words" and "state": "text", or a section's title. */
  edited?: string[]
  /** The text before, when it was rewritten. */
  before?: string[]
}

/** How much of a mechanic's code changed. */
export type Size = {
  /** Changed lines in all its files. */
  lines: number
  /** The same, with the lines of a file that several mechanics own split between them. */
  share: number
  files: number
  /** The file where most of it is, and how many other mechanics that file belongs to. */
  top: string
  topOthers: number
  /** Whether all, some or none of the files belong to others too. */
  split: "all" | "some" | "none"
}

/** Changed game code that is on no mechanic. `shared` is so on purpose; the rest belongs to nobody. */
export type Loose = { path: string; lines: number; shared: boolean; file?: "new" | "gone" }

/** A name in the code that came, went or got another value. `what` is the config's word for it. */
export type Value = { name: string; what: string; was?: string; is?: string; how: "new" | "gone" | "changed" }

/** A block inside a plan document: paragraph, list item (ordered/nested/checkbox), or preformatted code/table block. */
export type PlanBlock =
  | { k: "p"; text: string }
  | { k: "li"; text: string; depth: number; num?: string; checked?: boolean }
  | { k: "pre"; text: string; lang?: string; table?: true }

export type PlanSection = { title: string; blocks: PlanBlock[] }

/** A plan document parsed into blocks and sections so the page can show and diff it inline without dropping code or tables. */
export type PlanDoc = {
  path: string
  title: string
  blocks: PlanBlock[]
  sections: PlanSection[]
}

export type PlanDiff<D = PlanDoc> = { before?: D; after?: D }

/** Two versions of the game, and what lies between them. */
export type Compared<M = Mech, D = [M] extends [Mech] ? PlanDoc : PlanDoc | number> = {
  /** The mechanics of either side that are not as they are now. Null: not there. */
  before: Record<string, M | null>
  after: Record<string, M | null>
  /** Whether both sides have mechanic files. If not, only the code can say what changed. */
  told: boolean
  stated: Stated[]
  size: Record<string, Size>
  /** Changed lines of game code, and the files they are in. */
  lines: number
  files: number
  loose: Loose[]
  values: Value[]
  /** From the code alone, where there are no files to compare: mechanics that had no code before, and switches turned. */
  appeared: string[]
  flipped: Record<string, "on" | "off">
  /** Mechanics whose plan was edited. */
  plans: string[]
  /** Plan documents that changed between the two versions, by repo-relative path. */
  planDiffs?: Record<string, PlanDiff<D>>
  /** How strongly each mechanic is marked: a large part of the change, a small one, or it relies on one that changed. */
  mark: Record<string, "big" | "small" | "may">
  /** So much changed that nearly everything relies on it, and "may" is left out. */
  most: boolean
  /** Its code changed and its file says the same as before. */
  still: string[]
  /** What the files can't tell, from the config, and in how many files it changed. */
  unknowable: { say: string; files: number }[]
}

/** What went into the main branch in one go. */
export type Step = { id: string; at: string; title: string; number?: number; compared: Compared<Mech | number, PlanDoc | number> }

/** One of the owner's comments, as the agent answers it in the description of its draft. */
export type Answer = {
  /** The mechanic it is about. Without one it is a new idea, or `title` has the words that name no mechanic. */
  note?: string
  title: string
  /** The owner's words, as the agent quotes them. */
  said: string
  text: string[]
  points: string[]
  /** The mechanics the agent says it changed because of it. */
  changed: string[]
  ask?: { words: string; options: string[] }
}
/** What a draft answers. `agreed` is the day the owner agreed to it, and `text` what belongs to no comment. */
export type Answers = { agreed?: string; text: string[]; comments: Answer[] }

export type Change = {
  number: number
  title: string
  draft: boolean
  /** The day it was opened, YYYY-MM-DD. */
  opened: string
  /** Open changes it builds on, and is compared with. */
  on: number[]
  /**
   * What it says players will notice: something now, nothing yet, or nothing said although game code changes. "none": it
   * changes no game code.
   */
  notice: "now" | "later" | "unsaid" | "none"
  says?: Section
  /** Only a draft that answers comments has it. */
  answers?: Answers
  /** What the check would find wrong if it went in, and doesn't find now. */
  breaks: string[]
  /** Files where it conflicts with the main branch, and with other open changes. */
  conflicts: string[]
  against: { number: number; files: string[] }[]
  /** It conflicts so that it couldn't be tried on the game as it is: only what its author altered is compared. */
  apart?: true
  /** How many changes have gone in since it began. */
  behind: number
  compared: Compared<Mech, PlanDoc>
}

/** What is on the disk right now compared with the main branch, when running locally. */
export type LocalView = {
  branch: string
  dirty: boolean
  /** Number of changed files (tracked + untracked) relative to main. */
  changedFiles: number
  problems: { id?: string; file: string; say: string }[]
  compared: Compared
}

export type RoadmapRow = { number: number; list?: number; id?: string; title?: string; note: string }

export type Overview = {
  title: string
  /** Tells this project from every other, so that the browser keeps the comments on each apart. */
  project: string
  /** When this was collected, and the main branch then. */
  made: string
  main: { name: string; commit: string; at: string }
  /** Whether the wall currently reflects the working tree on disk rather than a git commit. */
  source?: "main" | "local"
  /** Why it may be older than it looks: the server could not be asked. */
  stale?: string
  /** What a path goes after to be opened, and the repository's page when it has one. */
  links: string
  repo?: string
  /** The mechanics' folder. */
  folder: string
  /** The plans' folder, when configured. */
  plansFolder?: string
  areas: Record<string, string>
  mechanics: Record<string, Mech>
  /** Parsed plan documents by repo-relative path, for inline reading and diffing. */
  plans?: Record<string, PlanDoc>
  roadmap: RoadmapRow[]
  /** SHA-256 of the roadmap file (LF-normalized), used to reject stale reorder edits. */
  roadmapHash?: string
  todo: Section[]
  problems: { id?: string; file: string; say: string }[]
  /** What the check compares with the code: the config's words for what must have one owner. */
  owned: string[]
  code?: { files: number; shared: number; unowned: number }
  /** The config has no `game_code`, so nobody can say whether a change altered the game's code. */
  blind?: true
  changes: Change[]
  /** Why the open changes, or some of them, are missing. */
  changesMissing?: string
  /** Everything that went in since the last look, or in the last week when there was none. */
  since?: { id: string; at: string; looked: boolean; count: number; compared: Compared<Mech, PlanDoc> }
  /** The local working tree compared against main, when collected locally. */
  local?: LocalView
  /** The same, one by one, newest first. The oldest are left out when there are very many. */
  steps: Step[]
  /** Deduplicated mechanic snapshots referenced by index from `steps`. */
  pool?: Mech[]
  /** Deduplicated plan snapshots referenced by index from `steps`. */
  planPool?: PlanDoc[]
}
