import { holds } from "./files.ts"
import type { Value } from "./overview/types.ts"
import type { Config, Mechanic } from "./types.ts"
import { NUMBER } from "./values.ts"

/** How many mechanics, how many files and how many numbers a note names before it stops. */
const NAMED = 6
const LISTED = 10
const NUMBERS = 8
/** A longer value, such as a whole table, isn't shown, only that it changed. */
const LONGEST = 40

/**
 * A note for game code among `files` that no mechanic names and the config doesn't call shared, or undefined. A note and
 * not an error: nothing is wrong with the game, and nobody should have to sort files before they can push.
 */
export function unowned(config: Config, folder: string, mechanics: Mechanic[], files: string[]): string | undefined {
  if (config.game_code === undefined || config.shared === undefined) return undefined
  const isGame = new RegExp(config.game_code)
  const known = [...mechanics.flatMap((m) => m.code), ...Object.values(config.shared).flat()]
  const left = files.filter((f) => isGame.test(f) && !holds(known, f))
  if (left.length === 0) return undefined
  return [
    `Note: ${left.length === 1 ? "1 file of game code belongs" : `${left.length} files of game code belong`} to no mechanic:`,
    ...left.slice(0, LISTED).map((f) => `  ${f}`),
    ...(left.length > LISTED ? [`  and ${left.length - LISTED} more`] : []),
    `Add each to "code" in its mechanic's file, or to "shared" in ${folder}/config.json when it serves many of them.`,
  ].join("\n")
}

/** One changed number as a line, short enough to read in a terminal. */
function numberLine({ name, how, was, is }: Value): string {
  const shown = (v: string | undefined) => v !== undefined && v.length <= LONGEST
  if (how === "gone") return `${name}: gone`
  if (how === "new") return shown(is) ? `${name}: new, ${is}` : `${name}: new`
  return shown(was) && shown(is) ? `${name}: ${was} → ${is}` : `${name}: changed`
}

/**
 * A note for a change that touches the game's code and no mechanic's file, or undefined. It is a question and never an
 * error: most such changes alter nothing a player would describe differently. A note that comes nearly every time is one
 * nobody reads, so a project that says where its numbers are, or what no file can tell, only gets it for those. The map
 * marks every mechanic whose code changed and whose file didn't.
 *
 * @param values what is set to something else than before, asked for only when the note may need it
 */
export function untouched(
  config: Config,
  folder: string,
  mechanics: Mechanic[],
  changed: string[],
  values: () => Value[] = () => [],
): string | undefined {
  if (config.game_code === undefined) return undefined
  const isGame = new RegExp(config.game_code)
  const game = changed.filter((f) => isGame.test(f))
  if (changed.some((f) => f.startsWith(`${folder}/`))) return undefined
  const pointed = config.numbers !== undefined || config.unknowable !== undefined
  const numbers = config.numbers?.some((s) => changed.includes(s.file)) ? values().filter((v) => v.what === NUMBER) : []
  const unknowable = (config.unknowable ?? []).filter((u) => game.some((f) => holds(u.paths, f)))
  if (pointed ? numbers.length + unknowable.length === 0 : game.length === 0) return undefined
  // The share of a mechanic's own code that changed, not the number of files: a mechanic that names a large folder would
  // otherwise come first every time.
  const near = mechanics
    .map((m) => ({ id: m.id, share: m.code.filter((c) => game.some((f) => holds([c], f))).length / m.code.length }))
    .filter((m) => m.share > 0)
    .sort((a, b) => b.share - a.share || (a.id < b.id ? -1 : 1))
  const files = game.length === 1 ? "1 file of game code changes" : `${game.length} files of game code change`
  const names =
    near
      .slice(0, NAMED)
      .map((m) => m.id)
      .join(", ") + (near.length > NAMED ? ` and ${near.length - NAMED} more` : "")
  return [
    pointed
      ? `Note: the check can't judge these, and nothing in ${folder} changes with them:`
      : `Note: ${files}, and nothing in ${folder}.`,
    ...numbers.slice(0, NUMBERS).map((v) => `  ${numberLine(v)}`),
    ...(numbers.length > NUMBERS ? [`  and ${numbers.length - NUMBERS} more numbers`] : []),
    ...unknowable.map((u) => `  ${u.say}`),
    ...(names === "" ? [] : [`Closest: ${names}.`]),
    "If players would notice a difference, update the mechanic's file. If not, there is nothing to do.",
  ].join("\n")
}
