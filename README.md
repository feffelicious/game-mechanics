# Game mechanics

Keeps track of what a game has and what is planned, in short files next to its code. Agents keep the files while they
work. A check notices when the files and the code disagree, and a map shows the whole game: what is live, what each thing
needs, and what an open pull request would change.

It knows nothing about any particular game, and works for one in any language. What is particular to yours is in one
config file.

- **You run a project that uses this:** read [Working with it](#working-with-it) and [The map](#the-map).
- **You are changing such a game, as an agent or by hand:** read [A mechanic's file](#a-mechanics-file) and
  [In every change](#in-every-change).
- **You want it in a project:** read [Setting it up](#setting-it-up).

## Working with it

You decide what a mechanic should be and what comes next. Agents keep the files.

| When you want to | Do this |
|---|---|
| Work from the live map with agents | `npm run mechanics:serve` — live wall, local working-tree diff, inline plans, owner edits, and an MCP server at `/mcp`. See [The live workbench and MCP](#the-live-workbench-and-mcp) |
| See a static snapshot of `main` and open PRs | `npm run mechanics:map` |
| Keep an idea | Click **+ Add a new idea file** in the Workbench, or tell an agent: "Add this as an idea in the mechanics: …". It takes a few lines and no plan |
| Choose what is next | Use the `↑` / `↓` buttons under **What's next** in the live workbench, or reorder `docs/mechanics/roadmap.md`. The order is yours: agents don't change it unasked |
| Agree a design | Click **Mark agreed today** on its card in the live workbench, or tell an agent which plan you agree to. It writes the day as `agreed` in the mechanic's file |
| Start work | Pick a mechanic and click **Plan** or **Build** in the live workbench (or name it: "Build the next part of `wall-climb`"). Its file leads to the plan, the code and what it depends on |
| See what a pull request would do to the game | `npm run mechanics:map` (or `mechanics:serve`), then **Changes** |
| Say what you want changed, or have an idea | Write it on its note in the map, or under **Comments**. Send directly in the live workbench or copy all of it to an agent in one go. See [Comments](#comments) |
| Note what you found while playing | Tell an agent: "Add to `wall-climb` what we saw when playing: …" |
| Drop something | Say so and why. Its state becomes `cut` and the reason stays, so nobody proposes it again without knowing it |

Two habits keep it worth reading. Read what changes in these files, since no script can tell whether a sentence is true.
And keep the files few and short: at most 50 or 60 of them, each read in under a minute.

## The map

`npm run mechanics:map` fetches the main branch and the open pull requests, makes one page of them and opens it in the
browser. With many open, that can take half a minute. The page is a wall of notes, one for each mechanic. What it
shows of the game comes from the files, the code, git and GitHub, so there is nothing to arrange or keep up to date by
hand. The only thing you can add is [comments](#comments), and they change nothing in the project. It is a file inside `.git`, so it is never checked in. Run the command again for a new one.

- **Each mechanic is a note, and each area has its colour.** A note's look says its state, as the key under the wall shows.
  In each area, what players have comes first and what was cut comes last. A black corner means known gaps. Drag to move
  the wall, and use the wheel or the buttons to zoom. Point at a note to read a little about it and see what it needs and
  what relies on it. Keys: `/` to find, arrow keys to move, `Escape` to put back, `b` between Before and After, `[` and `]`
  through changed notes, and `+`, `-` or `0` to zoom.
- **Click a note to pick it up.** Its card is then in the middle, what it needs on its left and what relies on it on its
  right. The rest wait in piles along the bottom. Escape, or **Whole wall**, puts it back.
- **Read plans inline.** Plan files linked from a mechanic open directly in a side panel, with word-by-word diffs when a
  pull request or local branch edits them.
- **What's next** lists the roadmap beside the wall, and numbers the notes by it.
- **Changes** lists the open pull requests by what players will notice. Choose one, and the wall shows the game with it in:
  what it changes keeps its colour, and an outline is what relies on that. **Before** and **After** go between the two.
  Pick up a note to read what was rewritten, word by word, and go through the changed ones with the arrows.
- **Compare** shows what went in since you last opened the map, or in the last week the first time.
- **A yellow "!"** is the one to look at: the mechanic's code changed and its file didn't. Often that is right. Sometimes
  the description is no longer true.

The lists and the cards keep apart what the author states, what was found in the code, what is only worked out from that,
and what can't be known. Lines in a file that several mechanics share are split between them, so a file that holds the
rules of half the game says little about which of them a change touches. A pull request that conflicts with the game is
shown by what its author changed, and the page says so.

`mechanics map` always shows the main branch and never the files you are working on. Only while the main branch has no
mechanics does it show the branch you are on, so that you can look before the first merge. It needs git 2.38 or newer,
and `gh` signed in for the open pull requests. Without `gh` it says that they are missing. `-- --offline` asks nobody,
`-- --no-open` only makes the page, and `-- --out <file>` puts it somewhere else.

## The live workbench and MCP

`npm run mechanics:serve` runs a local server on `127.0.0.1:4173` (change with `--port <n>`, skip opening the browser with
`--no-open`, skip GitHub fetches with `--offline`). It turns the map into a live workspace that talks directly to your
agents over MCP:

- **Local working tree vs `main`.** Switch between your current branch/uncommitted files and `main`, click **Diff local**
  to inspect your working tree changes word by word on the wall, and watch the page reload automatically as files change.
- **Safe owner edits in the browser.** Reorder `roadmap.md` with `↑` / `↓` under **What's next**, stamp or clear `agreed`
  dates on any mechanic card, and create new `idea` stub files from **Workbench**.
- **Intent-based tasks and live Q&A.** Open **Workbench** (or click **Plan**, **Build**, **Fix gaps**, or **+ Add to task**
  on any card), choose an intent (`Plan`, `Build`, `Draft notes`, `Review PR`, `Discuss`) and delivery (`Work directly` or
  `Draft PR`), and dispatch it. Connected agents receive the task, post status updates and clickable questions back to the
  browser, and wake up when you answer or click **Agree**.
- **Dual-era MCP endpoint at `/mcp` with SEP-3415 Events.** Serves both MCP `2026-07-28` (with
  `io.modelcontextprotocol/events` push & poll subscriptions) and legacy `2025-11-25` clients on localhost, protected by
  Host/Origin checks. Task and event state live in `.git/mechanics/workbench.json`, shared across processes and git worktrees.

### Connecting an agent

**Claude Code (HTTP MCP + MCP Events beta):**

```sh
# Register once while `mechanics serve` is running
claude mcp add --transport http game-mechanics http://127.0.0.1:4173/mcp

# Launch Claude Code with MCP Events enabled
CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1 claude
```

Then ask Claude to run the `watch_workbench` prompt (or `work_on_next_task`) so it subscribes to `task.created`,
`question.answered`, `task.agreed`, `task.feedback`, and `mechanics.changed` events.

**Stdio MCP clients (e.g. IDE agents):**

Configure the server command as `npx mechanics mcp` (runs in the repository root and shares the same
`.git/mechanics/workbench.json` store as `mechanics serve`).

**NDJSON event stream fallback (for scripts or Claude Code's `Monitor` tool):**

```sh
npx mechanics watch                 # stream new events as JSON lines
npx mechanics watch --from-start    # replay existing events, then stream
npx mechanics watch --event task.created
```

### Comments

Say what you want in your own words, and an agent works out what that changes.

1. **Write.** A note that is picked up has a field at the bottom of its card. An idea that is on no note goes under
   **Comments**.
2. **Copy (or send from Workbench).** In the static map, "Copy as a task for an agent" puts all of them in one text to
   paste to any agent — the static page sends nothing itself. In `mechanics serve`, comments also sync to the Workbench so
   connected agents can pick them up directly.
3. **Read the draft.** The agent opens a pull request that edits the files and answers every comment. Make the map again
   (or click **Refresh**), and the draft is under **Comments**. Each changed note has your words, the new text word by word,
   and the answer.
4. **Agree, or say more.** An answer to a question, a new comment and "Leave this out" are copied to the agent like the
   first ones, and it changes the same draft. "Agree to this draft", under the answers, is a text to copy too. The map
   shows a draft as agreed once the agent has written the day in the pull request.

After that, a new idea can go in at once. A note about something live says what players have today, so its new text waits
for the code that makes it true.

In the static map, comments are kept by the browser you write them in, on that computer. They stay when you make the map
again, but another browser doesn't have them, and they go if you clear its data for local files. To move them to another
browser or keep a copy, use **Back up or restore comments** under **Comments**. If your browser keeps nothing for a local
file, the page says so. A draft and its answers are on GitHub, so everyone in the project sees them.

## A mechanic's file

One file in `docs/mechanics` for each thing in the game that a player would name. This is the only place its state is
written. The file's name is its id.

```
---
name: Wall climb
area: moves
state: off
agreed: 2026-01-31
depends_on: [jump]
plans: [1-climb.md]
code:
  - src/climb.gd
owns:
  abilities: [CLIMB]
  switches: [climbing]
---

What players get, in two or three plain sentences.

## Known gaps

- You can climb through a ceiling.
```

`name`, `area`, `state` and the text are required, the rest only when there is something to say. A list stands on one line,
like `[a, b]`, or has each thing on a line of its own after `- `; those under `owns` stay on one line. The areas and what
can be owned are in `docs/mechanics/config.json`.

| State | Means |
|---|---|
| `idea` | Worth keeping. No plan |
| `planned` | There is a plan, or a clear list of what to build. `agreed` is the day the owner agreed the design |
| `building` | Part of it is merged, and players don't have it yet |
| `off` | The code is there, and it is switched off or nothing offers it |
| `live` | Players have it |
| `cut` | Taken out, or decided against. Kept so that nobody proposes it again without knowing why |

**`depends_on` is what it can't be without,** and not everything that affects it. It can't go in a circle. A game's
economy does, so leave out the way back: bread needs a mill, and the miller eats bread, but the mill comes first.

**`code`** holds the files and folders this mechanic is made of, so that a change's files lead to the mechanics it touches.
Two mechanics may name the same file. Code that serves many of them belongs to none and stands under `shared` in the
config, with a few words on what it is.

Below the text, use **Where it stands** or **What is left** for something unfinished, **Known gaps** for something live,
and **What playing showed** for what you learned by trying it. Numbers, rules and long reasons belong in the design
documents and the plans: link to them.

## In every change

Before you start, read the file of the mechanic you are changing and of those it depends on. Then:

- **A mechanic changed for players, or its state changed:** update its file in the same change.
- **Something new that the config lists under `owned`,** such as an ability: add it to the `owns` of one mechanic.
- **A new plan:** name it in a mechanic's `plans`, and give the plan no `Status` line. A plan for something new needs a new
  file, with the state `planned`, and a place on the roadmap.
- **The roadmap's order is the owner's.** Add what is new at the end, take out what is finished, and move nothing else.
- **When parts of a mechanic are in different states,** split it.

When the project works with pull requests, begin each with the heading `## What changes for players`: what they will see,
be able to do or lose, in the words you would use to them. If they will notice nothing, it says "Nothing" and what the
change is for. The map sorts the open changes by it.

**When the owner sends comments from the map,** change the mechanics' files on a branch, build nothing, and open a draft
pull request. Its description answers each comment in this form, which the map reads:

```
## Answers to comments

### Wall climb (`climb`)

> The owner's words, exactly as they wrote them.

What you changed and why, or why nothing should change.

Changed: `climb`, `jump`

Question: Should it work on ice too?
- Yes
- No

### A new idea

> The owner's words.

Added as an idea of its own.

Changed: `ghost`
```

"Changed" has the file names without `.md`, or `nothing`. Leave the question out when there is none. For more comments on a
draft, change that same pull request. When the owner agrees to it, write the day right under the first heading, as
`Agreed: 2026-01-31`. If they comment again after that, take the line away.

## What the check catches

`npm run mechanics` lists every mechanic by area, and fails when:

- something the config lists under `owned` belongs to no mechanic, or to two
- a mechanic is `live` with a switch of its own off, or anything but `live` with all of them on
- something live depends on something that isn't, or mechanics depend on each other in a circle
- a file, link, plan or piece of code that is named is not there
- a plan belongs to no mechanic, or has a `Status` line
- something planned, being built or switched off is missing from the roadmap
- something live, switched off or being built names no code, once the config has `shared`
- a pattern under `owned` or `numbers` finds nothing, because the code moved or the pattern is wrong

It can't tell whether the words are true. `-- --state planned,off` shows only those states.

Three things get a note and never fail:

- **Game code that belongs to no mechanic** and isn't shared.
- **A push that changes the game and no mechanic.** Where the config has `numbers` or `unknowable`, only a push that changes
  one of those, since nothing else here can judge them. It names the numbers, as in `JUMP_HEIGHT: 3 → 4`, and the closest
  mechanics. Without either, every push that changes game code. Most alter nothing a player would describe differently, so
  don't edit a file only to quiet the note.
- **What was already wrong before the branch began,** when it is pushed. Merging on GitHub runs no hook, so a contradiction
  can get into the main branch, and those who build on it aren't stopped for it.

## Setting it up

It needs Node 22.18 or newer, also when the game itself is not made with Node.

1. Write `allow-git=root` in a file named `.npmrc` beside your `package.json`, or npm 12 refuses to install from GitHub.
   Then:

   ```
   npm install --save-dev github:feffelicious/game-mechanics
   ```

2. Add the commands to `package.json`:

   ```json
   "mechanics": "mechanics",
   "mechanics:map": "mechanics map",
   "mechanics:serve": "mechanics serve",
   "mechanics:mcp": "mechanics mcp"
   ```

3. Make `docs/mechanics/config.json`. This one is for a platformer written in Godot:

   ```json
   {
     "title": "Hopper",
     "areas": { "moves": "Moves", "foes": "Foes" },
     "plans": { "folder": "docs/plans", "ignore": ["template.md"] },
     "roadmap": "docs/mechanics/roadmap.md",
     "game_code": "^src/",
     "owned": {
       "abilities": {
         "what": "ability",
         "from": [{ "file": "src/player.gd", "pattern": "^const ABILITY_(\\w+)" }]
       },
       "switches": {
         "what": "switch",
         "from": [{ "file": "src/flags.gd", "pattern": "^var (\\w+) := (?<value>true|false)" }]
       }
     }
   }
   ```

4. Write a file for each mechanic, and the roadmap. An agent can draft them from the code; you check the states.
5. Run `npm run mechanics`. It says what is missing.
6. Tell your agents in `AGENTS.md` or `CLAUDE.md` to read `docs/mechanics` before a change and to follow
   [In every change](#in-every-change). Without that the files go stale.

| In the config | Means |
|---|---|
| `title`, `areas` | Required. The project's name, and the headings the mechanics are listed under, in order |
| `owned` | Required, and may be `{}`. Lists in the code that the mechanics divide between them: abilities, enemies, routes. `pattern`'s first group is the name. When a group called `value` reads `true` or `false`, it is compared with the state. `after` and `before` limit it to [one part of the file](#one-list-in-a-file-with-more) |
| `plans` | The folder where each plan must belong to a mechanic, and the files in it that aren't plans |
| `roadmap` | The file that must list what is planned, being built or switched off |
| `game_code` | A pattern for the paths players meet, without tests. It tells a change to the game from one to its documents |
| `shared` | Game code that belongs to no mechanic on purpose: a few words on what it is, and its files and folders. Once it is there, even as `{}`, what is built must name its `code`, and game code that is neither there nor here gets a note |
| `numbers` | Where the game's numbers are, so that the map and the note before a push can say which ones a change alters. `pattern` finds a name and a `value`, as in `owned`, and `after` and `before` work the same |
| `unknowable` | What no file can tell once certain files change, such as how a model behaves with new instructions. The map and the note before a push say it. `say` is the sentence and `paths` the files or folders |

Start with one or two things in `owned`, the lists you would be annoyed to find something missing from. They are what
keeps the files honest.

### One list in a file with more

When a file holds several lists that look alike, say where yours is:

```json
{ "file": "src/types.gd", "after": "^enum Ability \\{$", "before": "^\\}", "pattern": "^  (\\w+)," }
```

Only what stands between the two is searched: from the end of the first match of `after`, to the first match of `before`
that follows. Either can be left out. When one matches nothing, nothing is found and the check says which. Let `after`
reach the end of its line, or `^` also matches in the middle of that line, where `after` ended.

### While you are still prototyping

Leave out `code`, `shared` and the check before a push. They slow you down while whole files are rewritten, and say little
while the rules of many mechanics share one file. The map then can't show which mechanics a change in the code touches. The
files, their states, what they need, what playing showed and the roadmap are worth it from the first day. Add the rest when
you mean to keep the code.

### Checking before a push

Copy [hooks](hooks) to `.githooks` in your project and let `npm install` turn them on, with
`"prepare": "node .githooks/install.mjs"` in `package.json`. A push that would add a contradiction then stops, and says
what to fix. It reads the commit that is pushed, so a fix has to be committed to count. What was wrong before the branch
began only gets a note.

### A newer version

```
npm update game-mechanics
```

`package-lock.json` holds the exact commit your project uses, so nothing changes in it until you do this. To go back, install
the one you had: `npm install --save-dev github:feffelicious/game-mechanics#<commit>`.

## Changing this tool

`npm install`, then `npm run check`. [AGENTS.md](AGENTS.md) has the rules.

The page is set in [Archivo](src/page/archivo-OFL.txt), under the SIL Open Font License.
