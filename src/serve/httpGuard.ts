/** Strict localhost Host and Origin validation for `mechanics serve` (DNS rebinding & cross-origin protection). */
import type { IncomingMessage, ServerResponse } from "node:http"

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"])

function hostnameOf(raw: string): string | undefined {
  try {
    return new URL(raw).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

export function isLocalHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false
  const host = hostnameOf(`http://${hostHeader}`)
  return host !== undefined && LOCAL_HOSTS.has(host)
}

export function isLocalOrigin(originHeader: string | undefined): boolean {
  // Missing/empty Origin passes (non-browser tools and top-level navigations omit it).
  if (originHeader === undefined || originHeader === "") return true
  const host = hostnameOf(originHeader)
  return host !== undefined && LOCAL_HOSTS.has(host)
}

export function guardLocalhost(req: IncomingMessage, res: ServerResponse, say?: (words: string) => void): boolean {
  if (!isLocalHost(req.headers.host)) {
    say?.(`[http] rejected Host=${req.headers.host ?? "<none>"} for ${req.method} ${req.url}`)
    res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" })
    res.end(JSON.stringify({ error: `Invalid Host header: ${req.headers.host ?? "<missing>"}` }))
    return false
  }
  if (!isLocalOrigin(req.headers.origin)) {
    say?.(`[http] rejected Origin=${req.headers.origin ?? "<none>"} for ${req.method} ${req.url}`)
    res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" })
    res.end(JSON.stringify({ error: `Invalid Origin header: ${req.headers.origin}` }))
    return false
  }
  return true
}
