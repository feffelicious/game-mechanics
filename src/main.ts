/**
 * `npm run mechanics`: every mechanic by area with its state, then anything that is wrong. Exits 1 when something is.
 * `npm run mechanics -- --state planned,off` shows only those states. `--quiet` prints only what is wrong. `--since
 * origin/main` adds a note when the branch changes game code and no mechanic, and speaks of files nobody owns only where
 * the branch changed them. `--at <commit>` reads that commit and not the files on the disk. `--folder <path>` reads
 * another folder than docs/mechanics. Paths are from the folder it is run in. Plain Node runs it (22.18 or newer): nothing
 * to install.
 */
import { execFileSync } from "node:child_process"
import { inCommit, onDisk } from "./files.ts"
import { CONFIG, loadAndCheck } from "./load.ts"
import { unowned, untouched } from "./since.ts"
import { STATE_WORDS, STATES } from "./types.ts"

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
const { config, mechanics, problems } = (() => {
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
if (problems.length > 0) {
  console.error(`\n${folder}: ${problems.length} to fix:`)
  for (const p of problems) console.error(`  ${p.file}: ${p.say}`)
  process.exitCode = 1
} else if (!quiet) {
  console.log("\nThe files agree with the code.")
}
const changed = since !== undefined ? changedSince(since) : undefined
for (const note of [
  changed && untouched(config, folder, mechanics, changed),
  unowned(config, folder, mechanics, (changed ?? files.all()).filter(files.exists)),
]) {
  if (note !== undefined) console.log(`\n${note}`)
}
