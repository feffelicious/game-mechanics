/** Where every note is, on the whole wall and around one that is picked up, and where the lines run. Numbers only, no page. */
import type { Layout } from "./map.ts"

/** Up to this width it is a phone: the page scrolls, and one thing is shown at a time (page.css has the same number). */
export const PHONE = 820
/** The strip under the wall. */
const FOOT = 46
/** The header's usual height. The arrangement goes by it, so that a header with a line more moves no note to another row. */
const HEADER = 72
/** Between two notes, and between two areas side by side. */
const GAP = 10
const APART = 32
const EDGE = 20
/** An area's name, and what is left under its last row. */
const NAME = 22
const UNDER = 12
/** The narrowest and the lowest a note gets. */
const NARROW = 84
const LOW = 50
const TEXT_LINE = 15

/** The window: its size, how tall the header is, and whether a list stands beside the wall. */
export type Room = { w: number; h: number; top: number; listed: boolean }
export type Box = { x: number; y: number; w: number; h: number }
/**
 * `one` and `two`: that many steps from the note picked up. `pile` and `fan`: in its area's pile, or spread out from it.
 * `sel`: the one picked up.
 */
export type Place = Box & { k: "wall" | "one" | "two" | "pile" | "fan" | "sel"; column?: number; thin?: boolean; wrap?: boolean }
export type Spots = Record<string, Place>
export type Wall = { at: Spots; heads: (Box & { area: string })[]; W: number; H: number; rows: string[][] }
export type Head = { words: string; x: number; y: number; w: number; right?: boolean }
export type Pile = Box & { area: string; ids: string[] }
export type Held = {
  at: Spots
  heads: Head[]
  piles: Pile[]
  card: Box
  H: number
  left: string[]
  right: string[]
  farLeft: string[]
  farRight: string[]
}

export const within = (low: number, n: number, high: number) => Math.max(low, Math.min(high, n))
export const isPhone = (r: Room) => r.w <= PHONE
const besideOf = (w: number) => (w > 1380 ? 372 : 332)
/** What is left for the wall beside a list, or for a note that is picked up. */
export const boardOf = (r: Room, held = false) => ({
  W: r.w - (r.listed && !isPhone(r) ? besideOf(r.w) : 0),
  H: r.h - r.top - (held ? 0 : FOOT),
})

// ── The whole wall ──────────────────────────────────────────────────────────────────────────────────────────────────
type Block = { area: string; ids: string[]; name: number }
type Band = { rows: number; on: Block[] }

const columnsOf = (b: Block, rows: number) => Math.ceil(b.ids.length / rows)
/** As wide as its notes, or as its name when that is wider. */
const widthOf = (b: Block, rows: number, w: number) => Math.max(columnsOf(b, rows) * (w + GAP) - GAP, b.name)
const bandWidth = (b: Band, w: number) => b.on.reduce((n, a) => n + widthOf(a, b.rows, w), 0) + (b.on.length - 1) * APART
/** The widest its notes can be. */
function noteWidth(bands: Band[], W: number, most: number): number {
  let w = most
  while (w > NARROW && bands.some((b) => bandWidth(b, w) > W - EDGE * 2)) w--
  return w
}
const rowsIn = (bands: Band[]) => bands.reduce((n, b) => n + b.rows, 0)
/** What is left for each row's notes, one above the other. */
const noteHeight = (bands: Band[], H: number) => (H - 18 - bands.length * NAME - (bands.length - 1) * UNDER) / rowsIn(bands) - GAP

/** How many lines a name takes. A word that doesn't fit counts as many, so that a wider note is chosen. */
function linesOf(name: string, letters: number): number {
  let [lines, used] = [1, 0]
  for (const { length } of name.split(" ")) {
    if (used > 0 && used + 1 + length > letters) {
      lines++
      used = length
    } else used += (used > 0 ? 1 : 0) + length
    if (length > letters) lines += 9
  }
  return lines
}

/**
 * Which areas stand beside each other, and in how many rows. For each width a note could have, the fewest rows that hold
 * them all in order; of those, the one that cuts the fewest names and leaves the largest notes.
 */
function arrange(blocks: Block[], names: string[], W: number, H: number): Band[] {
  const lowest = (on: Block[], w: number): Band => {
    const most = Math.max(...on.map((b) => b.ids.length))
    let rows = 1
    while (rows < most && bandWidth({ rows, on }, w) > W - EDGE * 2) rows++
    return { rows, on }
  }
  const cost = (b: Band, w: number) => (bandWidth(b, w) > W - EDGE * 2 && b.on.length > 1 ? Infinity : b.rows * (54 + GAP) + NAME + UNDER)
  let best: { bands: Band[]; score: number } | undefined
  const weigh = (bands: Band[]) => {
    const w = noteWidth(bands, W, 150)
    const free = noteHeight(bands, H)
    const h = Math.floor(within(LOW, free, 92))
    const cut = names.filter((n) => linesOf(n, (w - 13) / 6.05) > Math.floor((h - 5) / TEXT_LINE)).length
    const score = -Math.max(0, 54 - free) * rowsIn(bands) * 4 - cut * 14 + Math.min(w, 132) * 0.6 + Math.min(h, 84) * 0.5
    if (!best || score > best.score) best = { bands, score }
  }
  for (let w = 150; w >= NARROW; w -= 3) {
    weigh(blocks.map((b) => lowest([b], w)))
    const least: { sum: number; bands: Band[] }[] = [{ sum: 0, bands: [] }]
    for (let to = 1; to <= blocks.length; to++) {
      for (let from = 0; from < to; from++) {
        const band = lowest(blocks.slice(from, to), w)
        const sum = least[from]!.sum + cost(band, w)
        if (sum < (least[to]?.sum ?? Infinity) || !least[to]) least[to] = { sum, bands: [...least[from]!.bands, band] }
      }
    }
    weigh(least[blocks.length]!.bands)
  }
  return best?.bands ?? []
}

const blocksOf = (g: Layout, nameOf: (area: string) => string, W: number): Block[] =>
  g.areas.map((area) => ({
    area,
    ids: g.ids.filter((id) => g.placed[id]!.area === area),
    name: Math.min(W - EDGE * 2, Math.ceil(nameOf(area).length * 8.2)),
  }))

/**
 * Areas stand in bands, each a block of notes. The arrangement is chosen for the wall beside a list, whether one is open or
 * not, so opening one only squeezes the wall: every note keeps its neighbours.
 */
export function wallOf(g: Layout, nameOf: (area: string) => string, room: Room): Wall {
  const at: Spots = {}
  const heads: Wall["heads"] = []
  const rows: string[][] = []
  if (isPhone(room)) {
    const pad = 16
    const [w, h] = [(room.w - pad * 2 - GAP * 2) / 3, 84]
    let y = 8
    for (const b of blocksOf(g, nameOf, room.w)) {
      heads.push({ area: b.area, x: pad, y, w: room.w - pad * 2, h: NAME })
      y += 26
      b.ids.forEach((id, k) => (at[id] = { k: "wall", x: pad + (k % 3) * (w + GAP), y: y + Math.floor(k / 3) * (h + GAP), w, h }))
      y += Math.ceil(b.ids.length / 3) * (h + GAP) + 16
    }
    return { at, heads, W: room.w, H: y, rows }
  }
  const beside = room.w - besideOf(room.w)
  const names = g.ids.map((id) => g.placed[id]!.name)
  const bands = arrange(blocksOf(g, nameOf, beside), names, beside, room.h - HEADER - FOOT)
  const { W, H } = boardOf(room)
  const w = noteWidth(bands, W, 168)
  const h = bands.length > 0 ? Math.floor(within(LOW, noteHeight(bands, H), 92)) : 0
  let y = 8
  for (const band of bands) {
    const free = W - EDGE * 2 - band.on.reduce((n, b) => n + widthOf(b, band.rows, w), 0)
    const between = band.on.length > 1 ? within(NAME, free / (band.on.length - 1), 74) : 0
    const first = rows.length
    for (let k = 0; k < band.rows; k++) rows.push([])
    let x = EDGE
    for (const b of band.on) {
      const [columns, wide] = [columnsOf(b, band.rows), widthOf(b, band.rows, w)]
      heads.push({ area: b.area, x, y, w: wide + (b === band.on.at(-1) ? 0 : between - 8), h: NAME })
      b.ids.forEach((id, k) => {
        const row = Math.floor(k / columns)
        at[id] = { k: "wall", x: x + (k % columns) * (w + GAP), y: y + NAME + row * (h + GAP), w, h }
        rows[first + row]!.push(id)
      })
      x += wide + between
    }
    y += NAME + band.rows * (h + GAP) + UNDER
  }
  return { at, heads, W, H: Math.max(0, y - 6), rows: rows.filter((r) => r.length > 0) }
}
export const linesThatFit = (h: number) => Math.max(1, Math.floor((h - 5) / TEXT_LINE))
/** Whether a note this large on the screen can hold its name. With one line, or in a narrower note, most names are cut. */
export const isLegible = (w: number, h: number) => w >= 66 && linesThatFit(h) >= 2

/**
 * Every tie on the wall, each as a line that runs only where no note is: under the rows, and down between the notes. All
 * that lead from one mechanic share a lane, and so look like one line that branches.
 */
export function linksOf(g: Layout, wall: Wall): { from: string; to: string; d: string; arrow: string }[] {
  const { at, rows } = wall
  const rowOf = new Map(rows.flatMap((ids, r) => ids.map((id) => [id, r] as const)))
  const under = rows.map((ids) => at[ids[0]!]!.y + at[ids[0]!]!.h + GAP / 2)
  /** Where a line can pass a row, as near as possible to where it is wanted. */
  const pass = (r: number, wanted: number, lane: number) => {
    const boxes = rows[r]!.map((id) => at[id]!).sort((a, b) => a.x - b.x)
    const holes = [...boxes, undefined].map((b, k) => [k === 0 ? 0 : boxes[k - 1]!.x + boxes[k - 1]!.w, b ? b.x : wall.W] as const)
    const spots = holes.map(([l, r]) => (r - l <= GAP + 1 ? (l + r) / 2 + lane : within(l + 5 + lane, wanted, r - 5 + lane)))
    return spots.reduce((a, b) => (Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a))
  }
  const out: { from: string; to: string; d: string; arrow: string }[] = []
  g.ids.forEach((need, n) => {
    const lane = ((n % 4) - 1.5) * 1.7
    for (const user of g.rev[need]!) {
      const needs = g.M[user]!.needs.filter((id) => at[id])
      const [a, b] = [at[need]!, at[user]!]
      const [ra, rb] = [rowOf.get(need)!, rowOf.get(user)!]
      const start = Math.round(a.x + a.w / 2 + lane * 4)
      const end = Math.round(b.x + b.w / 2 + within(-b.w / 3, (needs.indexOf(need) - (needs.length - 1) / 2) * 9, b.w / 3))
      const down = ra <= rb
      let d = `M${start} ${down ? a.y + a.h : a.y}`
      let x = start
      for (let r = down ? ra : ra - 1; down ? r < rb - 1 : r > rb; r += down ? 1 : -1) {
        x = pass(down ? r + 1 : r, (x + end) / 2, lane)
        d += `V${under[r]! + lane}H${x}`
      }
      d += `V${under[ra === rb ? ra : down ? rb - 1 : rb]! + lane}H${end}V${down && ra !== rb ? b.y : b.y + b.h}`
      const arrow =
        down && ra !== rb
          ? `M${end - 4} ${b.y - 5}L${end} ${b.y - 1}L${end + 4} ${b.y - 5}`
          : `M${end - 4} ${b.y + b.h + 5}L${end} ${b.y + b.h + 1}L${end + 4} ${b.y + b.h + 5}`
      out.push({ from: need, to: user, d, arrow })
    }
  })
  return out
}

// ── One note picked up ──────────────────────────────────────────────────────────────────────────────────────────────
/** One step out from some mechanics, without those already met. */
function further(from: string[], next: (id: string) => string[], seen: Set<string>): string[] {
  const out: string[] = []
  for (const id of from)
    for (const n of next(id))
      if (!seen.has(n)) {
        seen.add(n)
        out.push(n)
      }
  return out
}

/** @param tall how tall the card's words are, once they have been drawn */
export function heldOf(g: Layout, id: string, room: Room, tall: number, fanned?: string): Held {
  const { W, H } = boardOf(room, true)
  const at: Spots = {}
  const heads: Head[] = []
  const left = g.placed[id]!.needs
  const right = g.placed[id]!.rev.filter((r) => !left.includes(r))
  const seen = new Set([id, ...left, ...right])
  let farLeft = further(left, (n) => g.placed[n]!.needs, seen)
  let farRight = further(right, (n) => g.placed[n]!.rev, seen)
  const names = [
    left.length > 0 ? "Needs" : "Needs nothing",
    ["Nothing relies on it", "Relies on it"][right.length] ?? "Rely on it",
  ] as const

  if (isPhone(room)) {
    const [pad, half] = [16, (W - 32 - GAP) / 2]
    let y = 64
    const put = (ids: string[], words: string, k: "one" | "two", h: number) => {
      heads.push({ words, x: pad, y, w: W - pad * 2 })
      y += 24
      ids.forEach((n, j) => (at[n] = { k, x: pad + (j % 2) * (half + GAP), y: y + Math.floor(j / 2) * (h + GAP), w: half, h }))
      y += Math.ceil(ids.length / 2) * (h + GAP) + (ids.length > 0 ? 10 : 4)
    }
    put(left, names[0], "one", 54)
    const card = { x: pad, y, w: W - pad * 2, h: tall || 320 }
    at[id] = { k: "sel", ...card }
    y += card.h + 22
    put(right, names[1], "one", 54)
    if (farLeft.length > 0) put(farLeft, "One step further: what those need", "two", 42)
    if (farRight.length > 0) put(farRight, "One step further: what relies on those", "two", 42)
    for (const n of g.ids) at[n] ??= { k: "pile", x: W / 2 - 40, y: card.y, w: 80, h: 40 }
    return { at, heads, piles: [], card, H: y + 20, left, right, farLeft, farRight }
  }

  // The piles, in as many rows as leave their names readable.
  const per = Math.max(1, Math.min(g.areas.length, Math.floor((W - EDGE * 2 + 12) / 104)))
  const pileRows = Math.ceil(g.areas.length / per)
  const pileWide = Math.min(150, (W - EDGE * 2 - (per - 1) * 12) / per)
  const pileTop = H - 10 - pileRows * 48

  // The card is always in the middle; what it needs is on its left, and what relies on it on its right.
  const [big, tiny, slim] = [W >= 1400, W < 1100, W < 960]
  const wide = big ? 372 : slim ? 270 : tiny ? 290 : W < 1340 ? 316 : 336
  const [y0, y1] = [80, pileTop - 16]
  const high = Math.max(60, y1 - y0)
  const mid = y0 + high / 2
  const space = big ? 52 : slim ? 18 : tiny ? 26 : 36
  const column = (
    ids: string[],
    x: number,
    w: number,
    h: number,
    gap: number,
    how: Partial<Place> & { k: Place["k"] },
    rows = ids.length,
  ) => {
    const top = Math.max(y0, mid - (rows * (h + gap) - gap) / 2)
    ids.forEach((n, j) => (at[n] = { x, y: top + j * (h + gap), w, h, ...how }))
    return top
  }
  /** One side of the card. Returns what there was no room for one step further out. */
  const flank = (one: string[], two: string[], words: string, isLeft: boolean): string[] => {
    const edge = isLeft ? W / 2 - wide / 2 : W / 2 + wide / 2
    const away = (from: number, w: number) => (isLeft ? edge - from - w : edge + from)
    if (one.length === 0) {
      heads.push({ words, x: away(space, 172), y: mid - 10, w: 172, right: isLeft })
      return two
    }
    const lowest = 23
    const fit = Math.max(1, Math.floor((high + 5) / (lowest + 5)))
    if (one.length > fit) {
      // More than one column holds: they stand in several, and what is one step further stays in the piles.
      const [near, between] = [28, 16]
      const all = W / 2 - wide / 2 - near - 12
      const columns = within(1, Math.ceil(one.length / fit), Math.floor((all + between) / (120 + between)))
      const w = Math.min(212, (all - (columns - 1) * between) / columns)
      const shown = one.slice(0, columns * fit)
      const rows = Math.ceil(shown.length / columns)
      const h = Math.floor(within(lowest, (high - (rows - 1) * 5) / rows, 40))
      let top = 0
      for (let c = 0; c < columns; c++)
        top = column(
          shown.slice(c * rows, (c + 1) * rows),
          away(near + c * (w + between), w),
          w,
          h,
          5,
          { k: "one", column: c, thin: true },
          rows,
        )
      const says = `${words}: ${shown.length < one.length ? `${shown.length} of ${one.length}, the rest are in the piles` : one.length}`
      heads.push({ words: says, x: isLeft ? away(near + (columns - 1) * (w + between), w) : edge + near, y: top - 24, w: all })
      return two
    }
    const many = one.length > 8
    const near = many ? Math.min(space, big ? 32 : slim ? 18 : 24) : space
    const w = many ? (slim ? 150 : tiny ? 170 : 212) : big ? 172 : slim ? 116 : tiny ? 130 : 150
    const between = many ? 5 : 13
    const h = Math.floor(within(lowest, (high - (one.length - 1) * between) / one.length, many ? 40 : 62))
    const x = away(near, w)
    const top = column(one, x, w, h, between, { k: "one", thin: many })
    heads.push({ words, x, y: top - 24, w })
    const outer = Math.min(252, W / 2 - wide / 2 - near * 2 - w - 6)
    if (two.length === 0 || outer < 110) return two
    // Each as near as can be to those it is tied to, so that few lines cross.
    const rank = (n: string) => {
      const tied = one.flatMap((o, k) => (g.placed[o]![isLeft ? "needs" : "rev"].includes(n) ? [k] : []))
      return tied.reduce((a, b) => a + b, 0) / tied.length
    }
    const sorted = [...two].sort((a, b) => rank(a) - rank(b))
    const shown = sorted.slice(0, Math.floor((high + 1) / 18))
    const each = (high - (shown.length - 1) * 3) / shown.length
    const h2 = outer < 215 && each >= 34 ? 34 : Math.floor(within(17, each, 28))
    const x2 = away(near * 2 + w, outer)
    const gap2 = within(1, (high - shown.length * h2) / shown.length, 6)
    const top2 = column(shown, x2, outer, h2, gap2, { k: "two", wrap: h2 === 34 })
    const more = shown.length < sorted.length ? `: ${shown.length} of ${sorted.length}` : ""
    heads.push({ words: `One step further${more}`, x: x2, y: top2 - 24, w: outer })
    return sorted.slice(shown.length)
  }
  const [noRoomLeft, noRoomRight] = [flank(left, farLeft, names[0], true), flank(right, farRight, names[1], false)]
  farLeft = farLeft.filter((n) => !noRoomLeft.includes(n))
  farRight = farRight.filter((n) => !noRoomRight.includes(n))

  const h = Math.max(60, Math.min(tall || 340, y1 - 6))
  const card = { x: W / 2 - wide / 2, y: within(10, mid - h / 2, y1 + 4 - h), w: wide, h }
  at[id] = { k: "sel", ...card }

  // Everything else goes to a pile by area along the edge. A pile can be fanned out to pick from.
  const piles = g.areas.map((area, k): Pile => {
    const ids = g.ids.filter((n) => g.placed[n]!.area === area && !at[n])
    const box = { x: EDGE + (k % per) * (pileWide + 12), y: pileTop + 10 + Math.floor(k / per) * 48, w: pileWide, h: 38 }
    const up = Math.max(1, Math.floor((box.y - 84) / 34))
    const across = Math.ceil(ids.length / up)
    const rows = Math.min(up, ids.length)
    ids.forEach((n, j) => {
      at[n] =
        fanned === area
          ? {
              k: "fan",
              x: within(12, box.x, Math.max(12, W - 12 - across * 236)) + Math.floor(j / up) * 236,
              y: box.y - 14 - (rows - (j % up)) * 34,
              w: 228,
              h: 30,
            }
          : { k: "pile", ...box }
    })
    return { area, ids, ...box }
  })
  return { at, heads, piles, card, H, left, right, farLeft, farRight }
}

/** The lines around the note picked up: to its neighbours, and from those one step further. Only for ties the version shown has. */
export function threadsOf(g: Layout, id: string, held: Held): { from: string; to: string; d: string; far: boolean }[] {
  const { at, card } = held
  const n = (x: number) => Math.round(x * 10) / 10
  const curve = (x: number, y: number, x2: number, y2: number) =>
    `M${n(x)} ${n(y)}C${n((x + x2) / 2)} ${n(y)} ${n((x + x2) / 2)} ${n(y2)} ${n(x2)} ${n(y2)}`
  const middle = (b: Box) => b.y + b.h / 2
  const out: { from: string; to: string; d: string; far: boolean }[] = []
  /** Lines meet the card spread out along its side, not in one knot. */
  const spread = (k: number, all: number) =>
    middle(card) + (all > 1 ? (k / (all - 1) - 0.5) * Math.min(card.h - 40, Math.max(0, (all - 1) * 16)) : 0)
  const near = (ids: string[], isLeft: boolean) => {
    const shown = ids.filter((o) => at[o]!.k === "one")
    const side = isLeft ? card.x : card.x + card.w
    const facing = (b: Box) => (isLeft ? b.x + b.w : b.x)
    const out_ = isLeft ? -1 : 1
    // From the top down, so that the lines to a side don't cross each other.
    const order = [...shown].sort((a, b) => at[a]!.y - at[b]!.y || (at[a]!.column ?? 0) - (at[b]!.column ?? 0))
    order.forEach((o, k) => {
      if (!(isLeft ? g.M[id]!.needs.includes(o) : g.M[o]!.needs.includes(id))) return
      const b = at[o]!
      const y = spread(k, order.length)
      let d = curve(side, y, facing(b), middle(b))
      if (b.column) {
        // Past the columns nearer the card, in the space above its own row.
        const first = at[shown.find((s) => !at[s]!.column)!]!
        const above = b.y - 2.5
        const x = facing(b)
        d = `${curve(side, y, facing(first) - out_ * 4, above)}H${n(x - out_ * 10)}C${n(x - out_ * 5)} ${n(above)} ${n(x - out_ * 5)} ${n(middle(b))} ${n(x)} ${n(middle(b))}`
      }
      out.push({ from: isLeft ? o : id, to: isLeft ? id : o, d, far: false })
    })
  }
  near(held.left, true)
  near(held.right, false)
  for (const f of held.farLeft)
    for (const o of held.left)
      if (g.M[o]!.needs.includes(f))
        out.push({ from: f, to: o, d: curve(at[f]!.x + at[f]!.w, middle(at[f]!), at[o]!.x, middle(at[o]!)), far: true })
  for (const f of held.farRight)
    for (const o of held.right)
      if (g.M[f]!.needs.includes(o))
        out.push({ from: o, to: f, d: curve(at[o]!.x + at[o]!.w, middle(at[o]!), at[f]!.x, middle(at[f]!)), far: true })
  return out
}

/** Where a small card about a note goes: beside it, where it hides the fewest of the notes it is about. */
export function tipSpot(about: Box, kin: Box[], w: number, h: number, W: number, H: number): { x: number; y: number } {
  const [right, left] = [about.x + about.w + 12, about.x - w - 12]
  const [under, over] = [about.y + about.h + 12, about.y - h - 12]
  const level = within(6, about.y - 20, Math.max(6, H - h - 6))
  const low = within(6, about.y + about.h - h, Math.max(6, H - h))
  const middle = within(8, about.x + about.w / 2 - w / 2, W - w - 8)
  const tries = [
    [right, level],
    [left, level],
    [middle, under],
    [middle, over],
    [right, low],
    [left, low],
    [right, under],
    [left, under],
    [right, over],
    [left, over],
  ].filter(([x, y]) => x! >= 4 && x! + w + 4 <= W && y! >= 4 && y! + h <= H + 2) as [number, number][]
  const hides = ([x, y]: [number, number]) => kin.filter((b) => x < b.x + b.w && b.x < x + w && y < b.y + b.h && b.y < y + h).length
  const best = tries.reduce<[number, number] | undefined>((a, b) => (!a || hides(b) < hides(a) ? b : a), undefined)
  return best ? { x: best[0], y: best[1] } : { x: within(8, right, Math.max(8, W - w - 8)), y: 6 }
}
