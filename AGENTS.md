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

## A new version

Set the number in `package.json`, commit, and push a tag with the same number (`v1.1.0`). Projects name the tag they use, so
never move one. A change to the files' format or to the config that makes an existing project fail is a new first number.
