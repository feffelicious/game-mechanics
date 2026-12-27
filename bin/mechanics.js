#!/usr/bin/env node
/**
 * `mechanics` checks docs/mechanics against the code (src/main.ts), `mechanics map` draws a static page (src/overview/main.ts),
 * `mechanics serve` runs the live workbench + MCP HTTP server (src/serve/main.ts), `mechanics mcp` runs the MCP server over
 * stdio (src/mcp/stdio.ts), `mechanics watch` streams workbench events as NDJSON (src/mcp/watch.ts), and
 * `mechanics pre-push` is for the git hook (src/push.ts).
 *
 * Node runs TypeScript by itself, but refuses to for an installed package. The hook below lets it, for the files of this
 * package and no others, so there is nothing to build.
 */
import { readFileSync } from "node:fs"
import module from "node:module"
import { fileURLToPath } from "node:url"

const { registerHooks, stripTypeScriptTypes } = module
const COMMANDS = {
  map: "overview/main.ts",
  serve: "serve/main.ts",
  mcp: "mcp/stdio.ts",
  watch: "mcp/watch.ts",
  "pre-push": "push.ts",
}
const file = Object.hasOwn(COMMANDS, process.argv[2] ?? "") ? COMMANDS[process.argv.splice(2, 1)[0]] : "main.ts"

if (!registerHooks || !stripTypeScriptTypes) {
  console.error(`mechanics: this needs Node 22.18 or newer, and this is ${process.version}.`)
  // An old Node must not stop a push.
  process.exit(file === "push.ts" ? 0 : 1)
}

// Taking the types out is still marked as experimental, and would say so on every run.
const warn = process.emitWarning
process.emitWarning = (warning, ...rest) => {
  if ((rest[0]?.type ?? rest[0]) !== "ExperimentalWarning") warn.call(process, warning, ...rest)
}

const own = new URL("../src/", import.meta.url)
registerHooks({
  load: (url, context, next) =>
    url.startsWith(own.href) && url.endsWith(".ts")
      ? { format: "module", source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), "utf8")), shortCircuit: true }
      : next(url, context),
})
await import(new URL(file, own).href)
