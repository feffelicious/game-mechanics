# Working on this tool

- **It must not know which game it is used for.** No game's name, words or paths in the code, the tests or the README. What
  is particular to a game goes in its config. The tests use an invented platformer, Hopper.
- **Keep runtime dependencies minimal and trusted.** Node and git power the check and static map; only the official MCP SDK
  packages (`@modelcontextprotocol/server`, `@modelcontextprotocol/node`) and `zod` are runtime dependencies for the MCP
  server and live workbench. The packages in `devDependencies` are for tests only.
- **There is no build.** The TypeScript is run as it is, so use only what can be erased: no enums, no parameter
  properties. `bin/mechanics.js` is plain JavaScript because Node refuses TypeScript from an installed package. Don't add
  a script named `prepare` or `build`: npm would then install the development packages in every project that uses this.
- **The page is one script.** `src/overview/html.ts` takes the types and imports out of `src/page/*.ts` and puts the files
  after each other, so a top-level name may be used only once among them.
- **The static map only reads.** `mechanics map` writes its page inside `.git` and nothing else, and the static page fetches
  nothing. Comments stay in the browser's storage under a key for the project (`src/page/talk.ts`) and work when storage is
  refused. Live features (SSE refresh, `/mcp`, task queue, and safe owner edits to `roadmap.md`, `agreed` dates, and new
  `idea` files) activate only when served on localhost by `mechanics serve` (signalled by `<script id="live">`), with strict
  localhost Host/Origin validation and durable task/event state inside `<git-common-dir>/mechanics/workbench.json`.
- **Two files share the format of a draft's answers.** `src/page/talk.ts` teaches it to an agent and `src/overview/answers.ts`
  reads it, as does the README under "In every change". Drafts that are open were written after the older text, so keep
  reading what was read before. Anyone can write a description: show it as text, and let no link in it do more than open.
- **It runs on Windows too,** where git writes some things differently.

`npm run check` runs the typecheck and the tests. After a change to the page, look at it in a browser, wide, narrow and with
a game that has long chains.

## What reaches the projects

Projects take whatever is on `main` when they run `npm update game-mechanics`, so `main` must always work: push only when
the checks pass, on Windows too. Raise the number in `package.json` with a change they will notice. When the files' format or
the config changes so that an existing project would fail, raise the first number and say in the commit what to do about it.
