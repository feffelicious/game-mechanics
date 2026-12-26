/**
 * `npm run mechanics:map`: draw the game's mechanics as one page, with every open change tried on it, and open it in the
 * browser. The page is a file of its own inside `.git`, so it is never checked in; run this again to bring it up to date.
 * `--no-open` only makes it, and doesn't count as a look at what is new. `--offline` asks nobody: the main branch as it
 * was last fetched, and no open changes. `--out <file>` puts it somewhere else. `--folder <path>` reads another folder than
 * docs/mechanics. The main branch is shown and never the files on the disk, and nothing in the project is changed. While
 * the main branch has no mechanics, in a project that is being set up, it shows what is committed on the branch in use.
 */
import { spawn } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { collect } from "./collect.ts"
import { html } from "./html.ts"
import { CONFIG } from "../load.ts"
import { Repo, type Pull } from "./repo.ts"
import type { Overview } from "./types.ts"

const args = process.argv.slice(2)
const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const offline = args.includes("--offline")
const folder = valueOf("--folder") ?? "docs/mechanics"
const say = (words: string) => process.stderr.write(`${words}\n`)

const repo = new Repo(process.cwd())
// All worktrees share this folder, so they also share the page and the memory of what was last looked at.
const own = resolve(repo.root, repo.git("rev-parse", "--git-common-dir").trim(), "mechanics")
const out = resolve(valueOf("--out") ?? join(own, "overview.html"))
const page = repo.page()

/** Why something is missing, in the tool's own words: the last line it wrote. */
const why = (e: unknown) => {
  const { code, stderr, message } = e as { code?: string; stderr?: string; message: string }
  if (code === "ENOENT") return "the GitHub command line tool, gh, isn’t installed"
  return (stderr?.trim().split("\n").pop() || message.split("\n")[0]!).replace(/\.$/, "")
}

let pulls: Pull[] | undefined
let pullsMissing: string | undefined
let stale: string | undefined
let { ref, name } = repo.main()
if (offline) {
  pullsMissing = "It was made offline."
  stale = "it was made offline"
} else {
  say(`Fetching ${name}${page ? " and the open changes" : ""}…`)
  if (page) {
    try {
      pulls = repo.pulls(page)
    } catch (e) {
      pullsMissing = `They couldn’t be read: ${why(e)}.`
    }
  } else pullsMissing = "They are read from GitHub, and this project isn’t there."
  if (ref.startsWith("origin/")) {
    try {
      repo.git("fetch", "--quiet", "--no-tags", "origin", name, ...(pulls ?? []).map((p) => `refs/pull/${p.number}/head`))
    } catch (e) {
      stale = `${name} couldn’t be fetched: ${why(e)}`
    }
  }
}

const has = (at: string) => repo.ask("rev-parse", "--verify", "--quiet", `${at}:./${folder}/${CONFIG}`) !== undefined
const setUp = has(ref)
if (!setUp && !has("HEAD")) {
  say(`There is no ${folder}/${CONFIG} in ${name}, or in what you have committed. The README of game-mechanics says how to set it up.`)
  process.exit(1)
}
if (!setUp) {
  const branch = repo.ask("branch", "--show-current") ?? "HEAD"
  say(`${name} has no mechanics yet, so this shows ${branch}.`)
  ref = "HEAD"
  name = branch
}

// What the trial merges make goes into a folder of its own that is thrown away, and not among the project's objects.
const objects = resolve(repo.root, repo.git("rev-parse", "--git-path", "objects").trim())
const scratch = mkdtempSync(join(tmpdir(), "mechanics-"))
/** Git reads a backslash in these as the start of an escape. */
const forGit = (path: string) => path.replaceAll("\\", "/")
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }))
process.env["GIT_ALTERNATE_OBJECT_DIRECTORIES"] = forGit(objects)
process.env["GIT_OBJECT_DIRECTORY"] = forGit(scratch)

const now = repo.git("rev-parse", `${ref}^{commit}`).trim()
const looks = join(own, "looks.json")
/** The commit shown last, and the one before it: looking twice at the same game doesn't forget what was new in it. */
type Looks = { shown: string; before?: string }
const read = (): Looks | undefined => {
  try {
    return JSON.parse(readFileSync(looks, "utf8")) as Looks
  } catch {
    return undefined
  }
}
const was = read()
const last = was?.shown === now ? was.before : was?.shown

let data: Overview
try {
  data = collect({
    repo,
    folder,
    now,
    branch: name,
    say,
    made: new Date().toISOString(),
    links: page ? `${page}/blob/${name}/` : `${pathToFileURL(repo.root).href}/`,
    ...(page !== undefined ? { page } : {}),
    ...(pulls ? { pulls } : {}),
    ...(pullsMissing !== undefined ? { pullsMissing } : {}),
    ...(stale !== undefined ? { stale } : {}),
    ...(last !== undefined ? { last } : {}),
  })
} catch (e) {
  say((e as Error).message)
  process.exit(1)
}
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, html(data))

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
say(
  `${data.title}: ${count(Object.keys(data.mechanics).length, "mechanic", "mechanics")}, ${count(data.changes.length, "open change", "open changes")}.${stale ? ` It may be out of date: ${stale}.` : ""}${pullsMissing && !offline ? ` The open changes are missing. ${pullsMissing}` : ""}`,
)
console.log(out)

if (!args.includes("--no-open")) {
  mkdirSync(own, { recursive: true })
  // What came since the last look is about the main branch.
  if (setUp) writeFileSync(looks, JSON.stringify({ shown: now, ...(last !== undefined ? { before: last } : {}) } satisfies Looks))
  const [command, ...rest] =
    process.platform === "win32" ? ["cmd", "/c", "start", "", out] : process.platform === "darwin" ? ["open", out] : ["xdg-open", out]
  // Nothing to open it with (a server, a container) is no failure: the path is printed.
  spawn(command!, rest, { stdio: "ignore", detached: true, windowsHide: true })
    .on("error", () => {})
    .unref()
}
