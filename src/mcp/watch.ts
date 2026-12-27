/**
 * `mechanics watch`: stream workbench events as newline-delimited JSON to stdout. Works as a lightweight fallback for
 * harnesses without native SEP-3415 MCP Events support (such as shell loops or monitor tools).
 */
import { resolve } from "node:path"
import { Repo } from "../overview/repo.ts"
import { EVENT_NAMES, WorkbenchStore, type EventName } from "../workbench/store.ts"

const args = process.argv.slice(2)
const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const fromStart = args.includes("--from-start")
const filterEvent = valueOf("--event") as EventName | undefined
if (filterEvent !== undefined && !EVENT_NAMES.includes(filterEvent)) {
  process.stderr.write(`Unknown event "${filterEvent}". Expected one of: ${EVENT_NAMES.join(", ")}\n`)
  process.exit(1)
}

const repo = new Repo(process.cwd())
const own = resolve(repo.root, repo.git("rev-parse", "--git-common-dir").trim(), "mechanics")
const store = new WorkbenchStore(own)

let cursor: string = fromStart ? "0" : store.queryEvents({ cursor: null }).cursor

function flush() {
  try {
    const res = store.queryEvents({ ...(filterEvent ? { name: filterEvent } : {}), cursor, maxEvents: 100 })
    cursor = res.cursor
    for (const ev of res.events) {
      process.stdout.write(`${JSON.stringify({ eventId: ev.eventId, name: ev.name, timestamp: ev.timestamp, cursor: String(ev.seq), data: ev.data })}\n`)
    }
  } catch (e) {
    process.stderr.write(`[mechanics-watch] ${(e as Error).message}\n`)
  }
}

if (fromStart) flush()
const unwatch = store.watchFile(flush)
const stop = () => {
  unwatch()
  process.exit(0)
}
process.on("SIGINT", stop)
process.on("SIGTERM", stop)
