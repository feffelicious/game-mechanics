# Working on this tool

- **It must not know which game it is used for.** No game's name, words or paths in the code, the tests or the README. What
  is particular to a game goes in its config. The tests use an invented platformer, Hopper.
- **Nothing is installed to run it.** Node and git only; the packages in `devDependencies` are for the tests.
- **There is no build.** The TypeScript is run as it is, so use only what can be erased: no enums, no parameter
  properties. `bin/mechanics.js` is plain JavaScript because Node refuses TypeScript from an installed package. Don't add
  a script named `prepare` or `build`: npm would then install the development packages in every project that uses this.
- **The page is one script.** `src/overview/html.ts` takes the types and imports out of `src/page/*.ts` and puts the files
  after each other, so a top-level name may be used only once among them.
- **It only reads.** The map writes its page inside `.git` and nothing else, and the page fetches nothing.
- **It runs on Windows too,** where git writes some things differently.

`npm run check` runs the typecheck and the tests. After a change to the page, look at it in a browser, wide, narrow and with
a game that has long chains.

## What reaches the projects

Projects take whatever is on `main` when they run `npm update game-mechanics`, so `main` must always work: push only when
the checks pass, on Windows too. Raise the number in `package.json` with a change they will notice. When the files' format or
the config changes so that an existing project would fail, raise the first number and say in the commit what to do about it.
