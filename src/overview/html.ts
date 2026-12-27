/** One HTML file with everything in it: the data, the page's code and style, and its typeface. Nothing is fetched. */
import { readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import { join } from "node:path"
import type { Overview } from "./types.ts"

const PAGE = join(import.meta.dirname, "../page")
/** The page's files, each before those that use it. */
const PARTS = ["dom.ts", "words.ts", "talk.ts", "diff.ts", "map.ts", "find.ts", "wall.ts", "panels.ts", "drafts.ts", "app.ts"]
const FONT = "archivo.woff2"

/**
 * The page's code as one script. Its files are written as ordinary modules, so that they are typechecked and tested like
 * any others; here the types go, and the imports and exports between them, since they end up side by side.
 */
export function script(): string {
  const parts = PARTS.map((f) =>
    stripTypeScriptTypes(readFileSync(join(PAGE, f), "utf8"))
      .replace(/^import\b[^"]*"[^"]+"$/gm, "")
      .replace(/^export /gm, ""),
  )
  return `"use strict";\n${parts.join("\n")}`
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;")

export type LiveBootstrap = {
  source: "main" | "local"
  branch: string
  folder: string
  mcpUrl?: string
}

export function html(data: Overview, live?: LiveBootstrap): string {
  const font = readFileSync(join(PAGE, FONT)).toString("base64")
  const face = `@font-face{font-family:Archivo;src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:100 900;font-stretch:62% 125%}`
  // In a script element only `<` can end it early, and JSON may write any character by its number.
  const json = JSON.stringify(data).replace(/</g, "\\u003c")
  const liveTag = live ? `\n<script type="application/json" id="live">${JSON.stringify(live).replace(/</g, "\\u003c")}</script>` : ""
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(data.title)}: mechanics</title>
<style>${face}
${readFileSync(join(PAGE, "page.css"), "utf8")}</style>
</head>
<body>
<div id="app"></div>
<script type="application/json" id="data">${json}</script>${liveTag}
<script>${script().replace(/<\/script/gi, "<\\/script")}
start()</script>
</body>
</html>
`
}
