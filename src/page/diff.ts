/**
 * What changed in a text, word by word. Pure, no page. One promise holds for all of it: what stayed plus what was taken
 * out is the old text, and what stayed plus what was put in is the new one, to the letter.
 */

/** A piece of two texts laid over each other: in both, only in the old one, or only in the new one. */
export type Piece = { x: string } | { del: string } | { ins: string }

/** A word or a sign, with the space before it. */
type Token = { gap: string; word: string }
type Run = { same: [Token, Token][] } | { del: Token[]; ins: Token[] }

/** From this likeness, one text is a rewritten version of another. Under it, one went and another came. */
const ALIKE = 0.45
/** Two texts longer than this together are not compared word by word: a mechanic's file is short, and the page must stay quick. */
const TOO_MUCH = 4_000_000

const tokens = (s: string): Token[] =>
  [...s.matchAll(/(\s*)([\p{L}\p{N}’'_#%-]+|[^\s]|$)/gu)].map((m) => ({ gap: m[1]!, word: m[2]! })).filter((t) => t.gap + t.word !== "")
const glued = (all: Token[]) => all.map((t) => t.gap + t.word).join("")
const lettersIn = (all: Token[]) => all.reduce((n, t) => n + t.word.length, 0)

/** The longest run of words two texts have in common, in order: where each stands in the one and in the other. */
function inCommon(a: Token[], b: Token[]): [number, number][] {
  const out: [number, number][] = []
  let from = 0
  while (from < a.length && from < b.length && a[from]!.word === b[from]!.word) out.push([from, from++])
  let [endA, endB] = [a.length, b.length]
  const last: [number, number][] = []
  while (endA > from && endB > from && a[endA - 1]!.word === b[endB - 1]!.word) last.unshift([--endA, --endB])
  const [wide, high] = [endB - from, endA - from]
  if (wide * high > TOO_MUCH) return [...out, ...last]
  const best = Array.from({ length: high + 1 }, () => new Uint16Array(wide + 1))
  for (let i = high - 1; i >= 0; i--)
    for (let j = wide - 1; j >= 0; j--)
      best[i]![j] = a[from + i]!.word === b[from + j]!.word ? best[i + 1]![j + 1]! + 1 : Math.max(best[i + 1]![j]!, best[i]![j + 1]!)
  for (let i = 0, j = 0; i < high && j < wide;) {
    if (a[from + i]!.word === b[from + j]!.word) out.push([from + i++, from + j++])
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++
    else j++
  }
  return [...out, ...last]
}

/** One text into another. */
export function reworded(old: string, now: string): Piece[] {
  if (old === now) return old === "" ? [] : [{ x: old }]
  const [a, b] = [tokens(old), tokens(now)]
  const runs: Run[] = []
  let [i, j] = [0, 0]
  for (const [p, q] of [...inCommon(a, b), [a.length, b.length] as const]) {
    if (p > i || q > j) runs.push({ del: a.slice(i, p), ins: b.slice(j, q) })
    if (p < a.length && q < b.length) {
      const last = runs.at(-1)
      if (last && "same" in last) last.same.push([a[p]!, b[q]!])
      else runs.push({ same: [[a[p]!, b[q]!]] })
    }
    ;[i, j] = [p + 1, q + 1]
  }
  // A stray word that happens to match, between two changes, only makes it harder to read.
  for (let k = 1; k < runs.length - 1; k++) {
    const [was, here, next] = [runs[k - 1]!, runs[k]!, runs[k + 1]!]
    if (!("same" in here) || "same" in was || "same" in next) continue
    const stray = here.same.length < 3 && lettersIn(here.same.map(([t]) => t)) < 9
    if (!stray || was.del.length + was.ins.length + next.del.length + next.ins.length <= 3) continue
    was.del.push(...here.same.map(([t]) => t), ...next.del)
    was.ins.push(...here.same.map(([, t]) => t), ...next.ins)
    runs.splice(k--, 2)
  }
  const out: Piece[] = []
  const put = (how: "x" | "del" | "ins", s: string) => {
    if (s === "") return
    const last = out.at(-1) as Record<string, string> | undefined
    if (last && how in last) last[how] += s
    else out.push({ [how]: s } as Piece)
  }
  for (const run of runs) {
    if ("same" in run) {
      for (const [t, u] of run.same) {
        if (t.gap !== u.gap) {
          put("del", t.gap)
          put("ins", u.gap)
        }
        put("x", (t.gap === u.gap ? t.gap : "") + t.word)
      }
      continue
    }
    // The space before both belongs to neither, or it would be struck through and underlined.
    const [gone, come] = [glued(run.del), glued(run.ins)]
    const gap = /^\s*/.exec(gone)![0]
    const shared = gone !== "" && come !== "" && gap === /^\s*/.exec(come)![0] ? gap : ""
    put("x", shared)
    put("del", gone.slice(shared.length))
    put("ins", come.slice(shared.length))
  }
  return out
}

function likeness(a: string, b: string): number {
  if (a === b) return 1
  const [x, y] = [tokens(a), tokens(b)]
  return (2 * lettersIn(inCommon(x, y).map(([i]) => x[i]!))) / Math.max(1, lettersIn(x) + lettersIn(y))
}

/** Which text of a list became which of another, in order. Null: it has no counterpart there. */
export function paired(old: string[], now: string[]): [string | null, string | null][] {
  const like = old.map((a) => now.map((b) => likeness(a, b)))
  const best = Array.from({ length: old.length + 1 }, () => new Array<number>(now.length + 1).fill(0))
  const both = (i: number, j: number) => (like[i]![j]! >= ALIKE ? like[i]![j]! + best[i + 1]![j + 1]! : 0)
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = now.length - 1; j >= 0; j--) best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, both(i, j))
  const out: [string | null, string | null][] = []
  let [i, j] = [0, 0]
  while (i < old.length || j < now.length) {
    if (i < old.length && j < now.length && both(i, j) > 0 && both(i, j) === best[i]![j]) out.push([old[i++]!, now[j++]!])
    else if (i < old.length && (j >= now.length || best[i + 1]![j]! >= best[i]![j + 1]!)) out.push([old[i++]!, null])
    else out.push([null, now[j++]!])
  }
  return out
}

/** Only what changed in a text, with a few words around it. */
export function excerpt(pieces: Piece[]): Piece[] {
  const start = (s: string, n: number) => s.slice(0, n).replace(/\s\S*$/, "")
  return pieces.map((p, k) => {
    if ("del" in p) return p.del.length > 220 ? { del: `${start(p.del, 190)} …` } : p
    if ("ins" in p) return p.ins.length > 220 ? { ins: `${start(p.ins, 190)} …` } : p
    if (p.x.length < 64) return p
    const before = k > 0 ? `${start(p.x, 26)} ` : ""
    const after = k < pieces.length - 1 ? ` ${p.x.slice(-26).replace(/^\S*\s/, "")}` : ""
    return { x: `${before}…${after}` }
  })
}
