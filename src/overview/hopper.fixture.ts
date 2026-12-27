/**
 * An invented platformer with a history and open changes, in a real repository, for the tests. A game on purpose far from
 * the one this package grew up beside: nothing here may know which game it draws.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { collect, type Asked } from "./collect.ts"
import { Repo, type Pull } from "./repo.ts"

const mechanic = (name: string, head: string, body: string) => `---\nname: ${name}\n${head}\n---\n\n${body}\n`
const CONFIG = {
  title: "Hopper",
  areas: { moves: "Moves", foes: "Foes", levels: "Levels", story: "Story" },
  plans: { folder: "docs/plans" },
  roadmap: "docs/mechanics/roadmap.md",
  game_code: "^src/",
  shared: { "What every level needs": ["src/engine.gd"] },
  owned: {
    abilities: { what: "ability", from: [{ file: "src/player.gd", pattern: "^const ABILITY_(\\w+)" }] },
    flags: { what: "flag", from: [{ file: "src/flags.gd", pattern: "^var (\\w+) := (?<value>true|false)" }] },
  },
  numbers: [{ file: "src/player.gd", pattern: "^const (\\w+) := (?<value>\\d+)" }],
  unknowable: [{ say: "How a jump feels.", paths: ["src/player.gd"] }],
}
const lines = (n: number, word: string) => Array.from({ length: n }, (_, i) => `# ${word} ${i}`).join("\n")
const PLAYER = `const ABILITY_JUMP = 1\nconst ABILITY_CLIMB = 2\nconst RUN_SPEED := 180\n${lines(20, "player")}\n`
const FOE = `${lines(20, "foe")}\n`
const CLIMB = mechanic(
  "Wall climb",
  "area: moves\nstate: off\nagreed: 2026-01-31\ndepends_on: [jump]\nplans: [1-climb.md]\ncode: [src/climb.gd]\nowns:\n  abilities: [CLIMB]\n  flags: [climbing]",
  "Hold on to walls.\n\nDesign: [climbing](../design.md#climb).\n\n## What is left\n\n- Try it with a controller. See [the plan](../plans/1-climb.md).",
)
const RUN = mechanic(
  "Run and skid",
  "area: moves\nstate: live\ncode: [src/player.gd]",
  "Hold the button to run. Turn at full speed and you skid.\n\n## Known gaps\n\n- The skid is silent.",
)
const SPIKES = mechanic(
  "Foes with spikes",
  "area: foes\nstate: live\ndepends_on: [stomp]\ncode: [src/foe.gd]",
  "Some foes can’t be landed on.",
)

export type Hopper = {
  root: string
  repo: Repo
  ask: (more?: Partial<Asked>) => ReturnType<typeof collect>
  commits: string[]
  pulls: Pull[]
  /** Open changes that answer comments: not among `pulls`, since most tests are about the others. */
  drafts: Pull[]
  end: () => void
}

export function hopper(): Hopper {
  // On a Mac the temporary folder is a link, and git answers with where it leads.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hopper-")))
  let at = ""
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
      env: { ...process.env, GIT_COMMITTER_DATE: at, GIT_AUTHOR_DATE: at },
    }).trim()
  const put = (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
  }
  const commit = (when: string, title: string, files: Record<string, string>) => {
    at = `${when}T18:00:00Z`
    put(files)
    git("add", "-A")
    git("commit", "-q", "-m", title)
    return git("rev-parse", "HEAD")
  }
  const pull = (
    number: number,
    from: string,
    title: string,
    body: string,
    files: Record<string, string>,
    more: Partial<Pull> = {},
  ): Pull => {
    git("checkout", "-q", "-B", `change-${number}`, from)
    return {
      number,
      title,
      body,
      draft: false,
      opened: "2026-02-10",
      head: commit("2026-02-10", title, files),
      headRef: `change-${number}`,
      baseRef: "main",
      ...more,
    }
  }

  git("init", "-q", "-b", "main")
  const first = commit("2026-01-10", "Eight levels, playable from start to end", {
    "src/player.gd": "const ABILITY_JUMP = 1\nconst RUN_SPEED := 160\n",
    "src/flags.gd": "var double_jump := true\n",
    "src/foe.gd": FOE,
    "src/level.gd": `${lines(6, "level")}\n`,
    "src/engine.gd": "# engine\n",
  })
  const second = commit("2026-01-20", "Wall climb, switched off (#11)", {
    "src/player.gd": PLAYER,
    "src/climb.gd": `${lines(8, "climb")}\n`,
    "src/flags.gd": "var double_jump := true\nvar climbing := false\n",
  })
  const third = commit("2026-02-05", "A file for each mechanic (#12)", {
    "docs/mechanics/config.json": JSON.stringify(CONFIG),
    "docs/mechanics/README.md": "Not a mechanic.",
    "docs/mechanics/roadmap.md":
      "# Roadmap\n\n1. **Play it.** With a friend\n   who has never seen it.\n2. [Wall climb](climb.md), for everyone.\n3. Ideas without a plan: [Ice](ice.md), [Race your own ghost](ghost.md).\n\nNot mechanics, but still to do:\n\n- A name for [the cat](../design.md).\n",
    "docs/mechanics/jump.md": mechanic(
      "Jump",
      "area: moves\nstate: live\ncode: [src/player.gd]\nowns:\n  abilities: [JUMP]\n  flags: [double_jump]",
      "You can jump, **twice**.",
    ),
    "docs/mechanics/run.md": RUN,
    "docs/mechanics/climb.md": CLIMB,
    "docs/mechanics/stomp.md": mechanic(
      "Stomp",
      "area: foes\nstate: live\ndepends_on: [jump]\ncode: [src/foe.gd]",
      "Land on a foe to flatten it.",
    ),
    "docs/mechanics/spikes.md": SPIKES,
    "docs/mechanics/platforms.md": mechanic(
      "Moving platforms",
      "area: levels\nstate: live\ndepends_on: [jump]\ncode: [src/level.gd]",
      "Some ground moves.",
    ),
    "docs/mechanics/ice.md": mechanic("Ice", "area: levels\nstate: idea\ndepends_on: [run]", "Floors that slide."),
    "docs/mechanics/ghost.md": mechanic(
      "Race your own ghost",
      "area: levels\nstate: idea\ndepends_on: [run, platforms]",
      "Run a level again beside your best time.",
    ),
    "docs/mechanics/lives.md": mechanic("Extra lives", "area: levels\nstate: cut", "Taken out. They made players careful."),
    "docs/plans/1-climb.md": "# Climb\n",
    "docs/design.md": "# Design\n",
  })
  git("checkout", "-q", "-b", "platforms")
  commit("2026-02-08", "work", {
    "src/level.gd": `${lines(6, "level")}\n${lines(4, "carry")}\n`,
    "docs/mechanics/platforms.md": mechanic(
      "Moving platforms",
      "area: levels\nstate: live\ndepends_on: [jump]\ncode: [src/level.gd]",
      "Some ground moves, and carries you with it.",
    ),
  })
  git("checkout", "-q", "main")
  at = "2026-02-09T18:00:00Z"
  git("merge", "-q", "--no-ff", "platforms", "-m", "Merge pull request #13 from hopper/platforms\n\nPlatforms that carry you")
  const now = git("rev-parse", "HEAD")

  const dash = pull(
    14,
    "main",
    "Dash, and a faster run",
    "Why not.\n\n## What changes for players\n\nA dash that goes through foes, and a faster run.\n\n### Later\n\n- A sound for it.\n\n## Tested\n\nYes.",
    {
      "src/player.gd": `${PLAYER.replace(":= 180", ":= 220")}const ABILITY_DASH = 3\n`,
      "src/flags.gd": "var double_jump := true\nvar climbing := true\n",
      "docs/mechanics/dash.md": mechanic(
        "Dash",
        "area: moves\nstate: live\ndepends_on: [jump]\ncode: [src/player.gd]\nowns:\n  abilities: [DASH]",
        "A short burst in any direction.",
      ),
      "docs/mechanics/climb.md": CLIMB.replace("state: off", "state: live"),
      "docs/mechanics/spikes.md": SPIKES.replace("landed on.", "landed on. A dash goes through them."),
    },
  )
  const pulls = [
    dash,
    pull(
      15,
      "change-14",
      "Foes that turn round",
      "",
      { "src/foe.gd": `${FOE}${lines(9, "turn")}\n`, "src/engine.gd": "# engine\n# faster\n", "src/lost.gd": "# lost\n" },
      { baseRef: "change-14", draft: true },
    ),
    pull(16, third, "Platforms that fall", "## What players will see once it is on\n\nPlatforms fall.", {
      "src/level.gd": `${lines(6, "level")}\n${lines(5, "fall")}\n`,
      "docs/mechanics/ice.md": mechanic("Ice", "area: levels\nstate: planned\ndepends_on: [run]\nplans: [2-ice.md]", "Floors that slide."),
      "docs/plans/2-ice.md": "# Ice\n",
    }),
    pull(17, "main", "A glide", "## What changes for players\n\nNothing. It is preparation.", {
      "src/player.gd": `${PLAYER}const ABILITY_GLIDE = 4\n`,
    }),
    pull(18, "main", "A better plan", "", { "docs/plans/1-climb.md": "# Climb\n\nSlower.\n" }),
  ]
  const drafts = [
    pull(
      21,
      "main",
      "A skid you can hear, and ice that melts",
      `The owner’s comments, as a draft. Nothing is built.

## Answers to comments

### Run and skid (\`run\`)

> The skid is boring.
> I want to hear it, and to see where I skidded.

A skid now screeches and leaves a mark. The mark needs ground that remembers, so I linked it to [Moving platforms](docs/mechanics/platforms.md).

#15 already changes how foes turn. It is not in the way.

Changed: \`run\`, \`platforms\`

Question: Should the marks stay until the level ends?
- Yes, all of them
- No, they fade

### A new idea

> Ice that melts when you stand on it.

Added as an idea of its own. Ice stays as it is.

Changed: \`melt\`

### Wall climb (\`climb\`)

> Turn it on for everyone!

I changed nothing. It is number 2 on the roadmap, and only a test with a controller is left.

Changed: nothing
`,
      {
        "docs/mechanics/run.md": RUN.replace("state: live", "state: live\ndepends_on: [platforms]")
          .replace("and you skid.", "and you skid, with a screech and a mark on the ground.")
          .replace("\n\n## Known gaps\n\n- The skid is silent.", ""),
        "docs/mechanics/platforms.md": mechanic(
          "Moving platforms",
          "area: levels\nstate: live\ndepends_on: [jump]\ncode: [src/level.gd]",
          "Some ground moves, and carries you with it. Skid marks move along.",
        ),
        "docs/mechanics/melt.md": mechanic(
          "Melting ice",
          "area: levels\nstate: idea\ndepends_on: [ice]",
          "It melts while you stand on it.",
        ),
      },
      { draft: true },
    ),
    pull(
      22,
      "main",
      "Stomping, in other words",
      "## Answers to comments\n\nAgreed: 2026-02-12\n\n### Stomp (`stomp`)\n\n> Say how high you bounce.\n\nDone.\n\nChanged: `stomp`\n",
      {
        "docs/mechanics/stomp.md": mechanic(
          "Stomp",
          "area: foes\nstate: live\ndepends_on: [jump]\ncode: [src/foe.gd]",
          "Land on a foe to flatten it, and bounce as high as you fell.",
        ),
      },
      { draft: true },
    ),
  ]
  git("checkout", "-q", "main")

  const repo = new Repo(root)
  return {
    root,
    repo,
    pulls,
    drafts,
    commits: [first, second, third, now],
    ask: (more = {}) =>
      collect({
        repo,
        folder: "docs/mechanics",
        now,
        branch: "main",
        pulls,
        links: "https://example.com/blob/",
        page: "https://example.com",
        made: "2026-02-10T20:00:00Z",
        ...more,
      }),
    end: () => rmSync(root, { recursive: true, force: true }),
  }
}
