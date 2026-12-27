/** What the overview asks git and GitHub. It never changes a branch, the index or the files on the disk. */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { Changed } from "./compare.ts"

/** A change that waits for review, as GitHub tells it. */
export type Pull = {
  number: number
  title: string
  body: string
  draft: boolean
  opened: string
  head: string
  headRef: string
  baseRef: string
}

export type Commit = { id: string; at: string; title: string; number?: number }

/** The most GitHub gives at a time. */
const PER_PAGE = 100

const zero = (out: string) => out.split("\0").filter((f) => f !== "")

export class Repo {
  readonly root: string
  constructor(root: string) {
    this.root = root
  }

  git(...args: string[]): string {
    return execFileSync("git", args, { cwd: this.root, encoding: "utf8", maxBuffer: 1 << 30, stdio: "pipe" })
  }
  /** The first line of an answer, or undefined when git refuses. */
  ask(...args: string[]): string | undefined {
    try {
      return (
        this.git(...args)
          .split("\n")[0]!
          .trim() || undefined
      )
    } catch {
      return undefined
    }
  }

  /** The project's page on GitHub, or undefined when it is somewhere else or nowhere. */
  page(): string | undefined {
    const url = this.ask("remote", "get-url", "origin") ?? ""
    const at = /github\.com[:/]+([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(url)
    return at ? `https://github.com/${at[1]}/${at[2]}` : undefined
  }

  /** The same for every copy and worktree of a project that is on GitHub, and else for every worktree of this copy. */
  project(folder: string, page?: string): string {
    const at = page?.toLowerCase() ?? pathToFileURL(resolve(this.root, this.ask("rev-parse", "--git-common-dir") ?? ".git")).href
    return `${at} ${this.ask("rev-parse", "--show-prefix") ?? ""}${folder}`
  }

  /** The branch the game is built from: `origin`'s own, or what is checked out where there is no remote. */
  main(): { ref: string; name: string } {
    const head = this.ask("symbolic-ref", "--short", "refs/remotes/origin/HEAD")
    for (const ref of [head, "origin/main", "origin/master"]) {
      if (ref !== undefined && this.ask("rev-parse", "--verify", "--quiet", ref) !== undefined)
        return { ref, name: ref.replace(/^origin\//, "") }
    }
    return { ref: "HEAD", name: this.ask("branch", "--show-current") ?? "HEAD" }
  }

  /** The open pull requests, oldest first. It throws when `gh` is missing, signed out or refused. */
  pulls(page: string): Pull[] {
    type Raw = {
      number: number
      title: string
      body: string | null
      draft: boolean
      created_at: string
      head: { sha: string; ref: string }
      base: { ref: string }
    }
    const all: Raw[] = []
    for (let n = 1; all.length === (n - 1) * PER_PAGE; n++) {
      const path = `repos/${page.replace("https://github.com/", "")}/pulls?state=open&per_page=${PER_PAGE}&page=${n}`
      all.push(
        ...(JSON.parse(
          execFileSync("gh", ["api", path], { cwd: this.root, encoding: "utf8", maxBuffer: 1 << 30, stdio: "pipe" }),
        ) as Raw[]),
      )
    }
    return all
      .map((p) => ({
        number: p.number,
        title: p.title,
        body: p.body ?? "",
        draft: p.draft,
        opened: p.created_at.slice(0, 10),
        head: p.head.sha,
        headRef: p.head.ref,
        baseRef: p.base.ref,
      }))
      .sort((a, b) => a.number - b.number)
  }

  /** The commits that went into `ref` one after another, newest first: a merged branch is one. */
  commits(ref: string, ...range: string[]): Commit[] {
    const out = this.git("log", "--first-parent", "-z", "--format=%H%x1f%cI%x1f%s%x1f%b", ...range, ref)
    return zero(out).map((record) => {
      const [id, at, subject, body] = record.replace(/^\n/, "").split("\x1f") as [string, string, string, string]
      const merged = /^Merge pull request #(\d+)/.exec(subject)
      const squashed = /^(.+) \(#(\d+)\)$/.exec(subject)
      const number = merged?.[1] ?? squashed?.[2]
      const title = merged ? (body.split("\n").find((l) => l.trim() !== "") ?? subject) : (squashed?.[1] ?? subject)
      // Newer versions of git write UTC as Z and older ones as +00:00.
      return { id, at: at.replace(/\+00:00$/, "Z"), title: title.trim(), ...(number !== undefined ? { number: Number(number) } : {}) }
    })
  }

  base(a: string, b: string): string | undefined {
    return this.ask("merge-base", a, b)
  }

  /** What differs between two versions, with the lines that were added and taken away together. */
  changed(from: string, to: string): Changed[] {
    const parts = this.git("diff", "--numstat", "--relative", "-M", "-z", from, to).split("\0")
    const out: Changed[] = []
    for (let i = 0; i < parts.length; i++) {
      const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i]!)
      if (!m) continue
      // A renamed file has its two names in the parts after it.
      const path = m[3] !== "" ? m[3]! : parts[(i += 2)]!
      out.push({ path, lines: (Number(m[1]) || 0) + (Number(m[2]) || 0) })
    }
    return out
  }

  /** The current checked-out branch name, or HEAD when detached. */
  branch(): string {
    return this.ask("branch", "--show-current") ?? "HEAD"
  }

  /** Whether the working tree has staged, unstaged, or untracked changes. */
  isDirty(): boolean {
    try {
      return this.git("status", "--porcelain", "--untracked-files=normal").trim() !== ""
    } catch {
      return false
    }
  }

  /** What differs between `from` and the working tree on disk, including untracked non-ignored files. */
  changedWorktree(from: string): Changed[] {
    // Diffing `from` directly against the working tree covers staged + unstaged + committed-on-branch changes in one call.
    const parts = this.git("diff", "--numstat", "--relative", "-M", "-z", from).split("\0")
    const byPath = new Map<string, number>()
    for (let i = 0; i < parts.length; i++) {
      const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i]!)
      if (!m) continue
      const path = m[3] !== "" ? m[3]! : parts[(i += 2)]!
      byPath.set(path, (Number(m[1]) || 0) + (Number(m[2]) || 0))
    }
    // Include untracked non-ignored files on disk.
    try {
      const untracked = zero(this.git("ls-files", "-z", "--others", "--exclude-standard"))
      for (const path of untracked) {
        if (byPath.has(path)) continue
        let lines = 1
        try {
          const text = readFileSync(join(this.root, path), "utf8")
          lines = text === "" ? 0 : text.split(/\r?\n/).length
        } catch {
          lines = 1
        }
        byPath.set(path, lines)
      }
    } catch {
      // Fall back to tracked diff only.
    }
    return [...byPath.entries()].map(([path, lines]) => ({ path, lines }))
  }

  /** `b` merged into `a`, in memory: the tree it would make, and the files that can't be merged. */
  merge(a: string, b: string): { tree: string; conflicts: string[] } {
    const args = ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", a, b]
    let out: string
    try {
      out = this.git(...args)
    } catch (e) {
      const { status, stdout } = e as { status?: number; stdout?: string }
      // 1 is git's word for "there are conflicts". Anything else is a failure, most likely a git from before 2.38.
      if (status !== 1 || !stdout)
        throw new Error(`${this.ask("version")} can't try one change on another in memory. Git 2.38 or newer can.`, { cause: e })
      out = stdout
    }
    const [tree, ...conflicts] = zero(out)
    // Git names them from the top of the repository, and everything else here is from the project's folder.
    const prefix = this.ask("rev-parse", "--show-prefix") ?? ""
    return { tree: tree!, conflicts: [...new Set(conflicts)].filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length)) }
  }

  /** A commit of `tree` that no branch leads to, so that something more can be merged into it. */
  pretend(tree: string, ...parents: string[]): string {
    const who = ["-c", "user.name=overview", "-c", "user.email=overview@localhost", "-c", "commit.gpgsign=false"]
    return this.git(...who, "commit-tree", tree, ...parents.flatMap((p) => ["-p", p]), "-m", "overview").trim()
  }
}
