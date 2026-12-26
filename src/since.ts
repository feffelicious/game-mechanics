import { holds } from "./files.ts"
import type { Config, Mechanic } from "./types.ts"

/** How many mechanics, and how many files, a note names before it stops. */
const NAMED = 6
const LISTED = 10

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

/**
 * A note for a change that touches the game's code and no mechanic's file, or undefined. It is a question and never an
 * error: most such changes alter nothing a player would describe differently.
 */
export function untouched(config: Config, folder: string, mechanics: Mechanic[], changed: string[]): string | undefined {
  if (config.game_code === undefined) return undefined
  const isGame = new RegExp(config.game_code)
  const game = changed.filter((f) => isGame.test(f))
  if (game.length === 0 || changed.some((f) => f.startsWith(`${folder}/`))) return undefined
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
    `Note: ${files}, and nothing in ${folder}.`,
    ...(names === "" ? [] : [`Closest: ${names}.`]),
    "If players would notice a difference, update the mechanic's file. If not, there is nothing to do.",
  ].join("\n")
}
