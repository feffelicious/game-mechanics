/**
 * `npm run mechanics:serve` / `mechanics serve`: run the live local map server with working-tree diff, auto-refresh,
 * and safe owner edits. Options: `--port <n>` (default 4173), `--no-open`, `--offline`, `--folder <path>`.
 */
import { spawn } from "node:child_process"
import { startWorkbenchServer } from "./workbench.ts"

const args = process.argv.slice(2)
const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const portRaw = valueOf("--port")
const port = portRaw !== undefined ? Number(portRaw) : 4173
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  process.stderr.write(`Invalid --port value: ${portRaw}\n`)
  process.exit(1)
}
const folder = valueOf("--folder") ?? "docs/mechanics"
const offline = args.includes("--offline")
const noOpen = args.includes("--no-open")

const say = (words: string) => process.stderr.write(`${words}\n`)

let srv: Awaited<ReturnType<typeof startWorkbenchServer>>
try {
  srv = await startWorkbenchServer({ root: process.cwd(), folder, port, offline, say })
} catch (e) {
  say((e as Error).message)
  process.exit(1)
}

say(`Mechanics workbench: ${srv.url}`)
say(`MCP Streamable HTTP: ${srv.mcpUrl}`)
say(`MCP stdio command:   npx mechanics mcp`)

if (!noOpen) {
  const [command, ...rest] =
    process.platform === "win32" ? ["cmd", "/c", "start", "", srv.url] : process.platform === "darwin" ? ["open", srv.url] : ["xdg-open", srv.url]
  spawn(command!, rest, { stdio: "ignore", detached: true, windowsHide: true })
    .on("error", () => {})
    .unref()
}

const stop = () => void srv.close().finally(() => process.exit(0))
process.on("SIGINT", stop)
process.on("SIGTERM", stop)
