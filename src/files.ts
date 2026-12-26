import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

/** A project's files, by paths from its root: as they are on the disk, or as one commit has them. */
export type Files = {
  read: (paths: string[]) => string[]
  exists: (path: string) => boolean
  /** The names in a folder. */
  list: (folder: string) => string[]
  /** Every file git knows or would add, or none where git can't say. */
  all: () => string[]
}

const git = (root: string, args: string[], input?: string): Buffer =>
  execFileSync("git", args, { cwd: root, maxBuffer: 1 << 30, stdio: "pipe", ...(input !== undefined ? { input } : {}) })
const names = (out: Buffer) =>
  out
    .toString("utf8")
    .split("\0")
    .filter((f) => f !== "")

/** Whether a list of files and folders holds a file, or a whole folder. */
export const holds = (paths: string[], path: string) => paths.some((p) => path === p || path.startsWith(`${p}/`))

export function onDisk(root: string): Files {
  return {
    read: (paths) => paths.map((p) => readFileSync(join(root, p), "utf8")),
    exists: (path) => existsSync(join(root, path)),
    list: (folder) => readdirSync(join(root, folder)).sort(),
    all: () => {
      try {
        return names(git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]))
      } catch {
        return []
      }
    },
  }
}

/** What `commit` holds, whatever is checked out or changed on the disk. It throws when there is no such commit. */
export function inCommit(root: string, commit: string): Files {
  const all = names(git(root, ["ls-tree", "-r", "-z", "--name-only", commit]))
  const known = new Set(all.flatMap((f) => f.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"))))
  return {
    // One git process for all of them: starting one for each file is slow on Windows.
    read: (paths) => {
      const out = git(root, ["cat-file", "--batch"], paths.map((p) => `${commit}:./${p}\n`).join(""))
      let at = 0
      return paths.map((p) => {
        const start = out.indexOf("\n", at) + 1
        const size = /^\w+ blob (\d+)\n$/.exec(out.toString("utf8", at, start))?.[1]
        if (size === undefined) throw new Error(`${p} is not a file in ${commit}`)
        at = start + Number(size) + 1
        return out.toString("utf8", start, at - 1)
      })
    },
    exists: (path) => known.has(path.replace(/\/$/, "")),
    list: (folder) =>
      [...known]
        .filter((f) => f.startsWith(`${folder}/`) && !f.slice(folder.length + 1).includes("/"))
        .map((f) => f.slice(folder.length + 1))
        .sort(),
    all: () => all,
  }
}
