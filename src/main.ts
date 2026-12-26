/**
 * `npm run mechanics`: every mechanic by area with its state, then anything that is wrong. Exits 1 when something is.
 * `npm run mechanics -- --state planned,off` shows only those states. `--quiet` prints only what is wrong. `--since
 * origin/main` is about what the branch adds: what was wrong before it began gets a note and doesn't fail, files nobody
 * owns are named only where the branch changed them, and a change to the game with no mechanic changed gets a note. `--at
 * <commit>` reads that commit and not the files on the disk. `--folder <path>` reads another folder than docs/mechanics.
 * Paths are from the folder it is run in. Plain Node runs it (22.18 or newer): nothing to install.
 */
import { execFileSync } from "node:child_process"
import { inCommit, onDisk } from "./files.ts"
import { CONFIG, loadAndCheck } from "./load.ts"
import { unowned, untouched } from "./since.ts"
import { STATE_WORDS, STATES } from "./types.ts"
import { valuesBetween, valuesOf } from "./values.ts"

const args = process.argv.slice(2)
const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const quiet = args.includes("--quiet")
const only = valueOf("--state")?.split(",")
const since = valueOf("--since")
const folder = valueOf("--folder") ?? "docs/mechanics"
const at = valueOf("--at")
const root = process.cwd()
const files = at !== undefined ? inCommit(root, at) : onDisk(root)
if (!files.exists(`${folder}/${CONFIG}`)) {
  console.error(`There is no ${folder}/${CONFIG} here. The README of game-mechanics says how to set it up.`)
  process.exit(1)
}
const { config, mechanics, problems, found } = (() => {
  try {
    return loadAndCheck(files, folder)
  } catch (e) {
    console.error((e as Error).message)
    process.exit(1)
  }
})()

/** The files changed since the branch left `base`, or none when git can't say (no such branch, not a repository). */
function changedSince(base: string): string[] {
  try {
    const range = `${base}...${at ?? "HEAD"}`
    const out = execFileSync("git", ["diff", "--name-only", "--relative", "-z", range], { cwd: root, encoding: "utf8", stdio: "pipe" })
    return out.split("\0").filter((f) => f !== "")
  } catch {
    return []
  }
}

/** The project where the branch left `base`, or undefined when git can't say or there were no mechanics to read. */
function whereItLeft(base: string) {
  try {
    const left = execFileSync("git", ["merge-base", base, at ?? "HEAD"], { cwd: root, encoding: "utf8", stdio: "pipe" }).trim()
    const files = inCommit(root, left)
    return { files, ...loadAndCheck(files, folder) }
  } catch {
    return undefined
  }
}
let left: { is: ReturnType<typeof whereItLeft> } | undefined
/** Read once, and only when something has to be compared with it. */
const before = () => (left ??= { is: since === undefined ? undefined : whereItLeft(since) }).is

if (!quiet) {
  console.log(`\n${config.title}: ${mechanics.length} mechanics`)
  console.log(STATES.map((s) => `${STATE_WORDS[s]} ${mechanics.filter((m) => m.state === s).length}`).join(" · "))
  for (const [area, words] of Object.entries(config.areas)) {
    const here = mechanics.filter((m) => m.area === area && (!only || only.includes(m.state)))
    if (here.length === 0) continue
    console.log(`\n${words}`)
    for (const m of here) console.log(`  ${STATE_WORDS[m.state].padEnd(13)} ${m.name}  (${m.id})`)
  }
}
// Whoever builds on a branch that was already wrong didn't make it so, and shouldn't have to mend it to go on.
const wrongBefore = new Set(problems.length > 0 ? before()?.problems.map((p) => p.file + p.say) : [])
const added = problems.filter((p) => !wrongBefore.has(p.file + p.say))
const inherited = problems.filter((p) => wrongBefore.has(p.file + p.say))
if (added.length > 0) {
  console.error(`\n${folder}: ${added.length} to fix:`)
  for (const p of added) console.error(`  ${p.file}: ${p.say}`)
  process.exitCode = 1
}
if (inherited.length > 0) {
  console.log(`\nNote: ${inherited.length} to fix in ${folder} from before this branch. Nothing here stops for it:`)
  for (const p of inherited) console.log(`  ${p.file}: ${p.say}`)
}
if (problems.length === 0 && !quiet) console.log("\nThe files agree with the code.")
const changed = since !== undefined ? changedSince(since) : undefined
const changedValues = () => {
  const from = before()
  return from ? valuesBetween(valuesOf(from.files, from.config, from.found), valuesOf(files, config, found)) : []
}
for (const note of [
  changed && untouched(config, folder, mechanics, changed, changedValues),
  unowned(config, folder, mechanics, (changed ?? files.all()).filter(files.exists)),
]) {
  if (note !== undefined) console.log(`\n${note}`)
}
