/**
 * What a mechanic's file and the game's config hold. Nothing in this package names a game: areas, folders and how to
 * find things in the code all come from the config (docs/mechanics/config.json here).
 */

/** Where a mechanic is on the way to the players. `docs/mechanics/README.md` says what each means. */
export const STATES = ["idea", "planned", "building", "off", "live", "cut"] as const
export type State = (typeof STATES)[number]

export const STATE_WORDS: Record<State, string> = {
  idea: "Idea",
  planned: "Planned",
  building: "Being built",
  off: "Switched off",
  live: "Live",
  cut: "Cut",
}

export type Mechanic = {
  /** The file's name without `.md`; what `depends_on` and the roadmap use. */
  id: string
  name: string
  area: string
  state: State
  /** The day the owner agreed the design, YYYY-MM-DD. Absent: not agreed, or nothing to agree. */
  agreed?: string
  depends_on: string[]
  /** File names in the config's plans folder. */
  plans: string[]
  /** Files or folders, from the repository's root. */
  code: string[]
  /** Names found in the code, by the config's groups (here `ops` and `switches`). */
  owns: Record<string, string[]>
  body: string
}

/**
 * One place to look for names in the code. The pattern's first group is the name; a group called `value` is optional.
 * `after` and `before` limit the search to the part of the file between them: the first match of `after`, and the first of
 * `before` from there on.
 */
export type Source = { file: string; pattern: string; after?: string; before?: string }

export type Config = {
  title: string
  /** Area key to the words shown for it, in the order they are shown. */
  areas: Record<string, string>
  plans?: {
    folder: string
    /** Files in the folder that are not plans. */
    ignore?: string[]
  }
  /** An ordered list of what comes next. It links to mechanics and never repeats their state. */
  roadmap?: string
  /**
   * A pattern for the paths of the code players meet. A push that changes it and no mechanic gets a note: for every such
   * change, or only for what `numbers` and `unknowable` point out once either is there.
   */
  game_code?: string
  /**
   * Game code that belongs to no mechanic on purpose: what it is, to its files and folders. Once this is there, game
   * code that is neither here nor in a mechanic's `code` gets a note.
   */
  shared?: Record<string, string[]>
  /** Things in the code that must each belong to exactly one mechanic. */
  owned: Record<string, { what: string; from: Source[] }>
  /** Where the game's numbers are, so that the map and the note before a push can say which ones a change alters. */
  numbers?: Source[]
  /** What no file can tell once something in these files or folders changes. */
  unknowable?: { say: string; paths: string[] }[]
}

/** A name found in the code, and what it is set to when the pattern can read it ("true" / "false" for a switch). */
export type Found = { name: string; value?: string; file: string }

export type Problem = { file: string; say: string }
