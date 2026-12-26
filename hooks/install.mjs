// Run by `npm install`: tells git to use the hooks in this folder. It never replaces hooks someone already has, and never
// fails an install.
import { execFileSync } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"

const OURS = ".githooks"
const git = (...args) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
  } catch {
    return undefined
  }
}

const common = git("rev-parse", "--git-common-dir")
if (common !== undefined && existsSync(OURS)) {
  const now = git("config", "core.hooksPath")
  const folder = join(common, "hooks")
  const theirs = existsSync(folder) ? readdirSync(folder).filter((f) => !f.endsWith(".sample")) : []
  if (!now && theirs.length === 0) git("config", "--local", "core.hooksPath", OURS)
  else if (now !== OURS) {
    console.log(`Git hooks: left as they are (${now || theirs.join(", ")}). ${OURS}/pre-push checks docs/mechanics if you want it.`)
  }
}
