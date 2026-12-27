/**
 * `mechanics mcp`: run the dual-era MCP server over stdio, sharing the same `.git/mechanics/workbench.json` store as
 * `mechanics serve`. Supports both MCP 2026-07-28 (with SEP-3415 Events) and legacy 2025-11-25 clients.
 */
import { resolve } from "node:path"
import { serveStdio } from "@modelcontextprotocol/server/stdio"
import { Repo } from "../overview/repo.ts"
import { WorkbenchStore } from "../workbench/store.ts"
import { createMechanicsMcp } from "./server.ts"

const args = process.argv.slice(2)
const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const folder = valueOf("--folder") ?? "docs/mechanics"

const repo = new Repo(process.cwd())
const own = resolve(repo.root, repo.git("rev-parse", "--git-common-dir").trim(), "mechanics")
const store = new WorkbenchStore(own)

const { factory } = createMechanicsMcp({ root: repo.root, folder, store })
const handle = serveStdio(factory, {
  onerror: (e) => process.stderr.write(`[mechanics-mcp] ${e.message}\n`),
})

const stop = () => void handle.close().finally(() => process.exit(0))
process.on("SIGINT", stop)
process.on("SIGTERM", stop)
