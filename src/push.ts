/**
 * `mechanics pre-push`, run by the git hook in hooks/pre-push: do the mechanics still agree with the code? It reads the
 * commits that are pushed and not the files on the disk, so a fix that is not committed yet doesn't count, and
 * unfinished work beside it does no harm. A push that would add a contradiction stops here. One that was there before the
 * branch began, or a change to the game with no mechanic changed, goes through with a note.
 */
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { CONFIG } from "./load.ts"
import { Repo } from "./overview/repo.ts"

const FOLDER = "docs/mechanics"
const repo = new Repo(process.cwd())
const { ref } = repo.main()
// Without a main branch on the other side there is nothing to compare with: everything in the push is new.
const since = ref === "HEAD" ? [] : ["--since", ref]

// Git gives a line for each ref: the local one, its commit, the remote one, its commit.
for (const line of readFileSync(0, "utf8").split("\n")) {
  const [, commit, to] = line.split(" ")
  if (!commit || !to?.startsWith("refs/heads/")) continue
  // A deleted branch, or one from before there were mechanics, has nothing to check.
  if (repo.ask("rev-parse", "--verify", "--quiet", `${commit}:${FOLDER}/${CONFIG}`) === undefined) continue
  const check = [join(import.meta.dirname, "../bin/mechanics.js"), "--quiet", ...since, "--at", commit]
  if (spawnSync(process.execPath, check, { stdio: ["ignore", 2, 2] }).status !== 0) {
    console.error("\nNot pushed. Fix the lines above, commit, and push again.")
    process.exit(1)
  }
}
