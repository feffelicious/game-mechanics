/**
 * The page: what is shown, what a click does, and how it is drawn. `overview/html.ts` puts this file and those it imports
 * side by side in one script, so a name may stand at the top of only one of them.
 */
import type { Overview } from "../overview/types.ts"
import { h, patch, type Drawn } from "./dom.ts"
import { inState, search } from "./find.ts"
import { layOut, reach, side, type Layout } from "./map.ts"
import { changeOf, comparedOf, panelOf, stepOf, swatchOf, type Group, type Pair, type Row, type Shown, type View } from "./panels.ts"
import { brief, clock, day, hasGap, LITS, percent, share, some, type Bit, type Go, type Lit } from "./words.ts"

type Look = { view: View; pair?: Pair | undefined; after: boolean; q: string; lit?: Lit | undefined; onMap: boolean }
type Page = Look & { past: Look[]; all: boolean; at?: string; keyAt: Lit }

/** Narrower than this, one thing is shown at a time (page.css has the same number). */
const PHONE = 820
/** The room for the areas' names, and the map's own margin in its window (page.css). */
const NAMES = 86
const INSET = 24
const LOOKS_KEPT = 20
const DAY = 86_400_000

export function start() {
  const P = JSON.parse(document.getElementById("data")!.textContent!) as Overview
  const app = document.getElementById("app")!
  const page: Page = { ...opening(P, location.hash), past: [], all: false, keyAt: "live" }
  let mapAt = 0
  let left: View["k"] | undefined
  const layouts = new Map<string, Layout>()

  // ── Moving about ──────────────────────────────────────────────────────────────────────────────────────────────────
  const look = (): Look => ({ view: page.view, pair: page.pair, after: page.after, q: page.q, lit: page.lit, onMap: page.onMap })
  const go = (next: Partial<Look>) => {
    page.past = [...page.past, look()].slice(-LOOKS_KEPT)
    set({ onMap: false, ...next })
  }
  const start_ = (next: Partial<Look>) => {
    page.past = []
    set({ q: "", lit: undefined, onMap: false, ...next })
  }
  const samePair = (a?: Pair, b?: Pair) => JSON.stringify(a) === JSON.stringify(b)
  const back = () => {
    left = page.view.k
    const to = page.past.pop() ?? {
      view: { k: page.pair ? "cmp" : "next" } as View,
      pair: page.pair,
      after: true,
      q: "",
      lit: undefined,
      onMap: !page.pair,
    }
    set({ ...to, after: samePair(to.pair, page.pair) ? page.after : to.after })
  }
  const follow = (to: Go) => {
    if ("all" in to) {
      page.all = true
      draw()
    } else if ("mech" in to) {
      page.at = to.mech
      if (page.view.k === "mech" && page.view.id === to.mech) back()
      else go({ view: { k: "mech", id: to.mech } })
    } else go({ view: { k: "cmp" }, pair: to, after: true, q: "", lit: undefined })
  }

  function set(next: Partial<Look>) {
    const was = { view: page.view, onMap: page.onMap }
    if (was.onMap) mapAt = scrollY
    Object.assign(page, next, { all: false })
    try {
      history.replaceState(null, "", hashOf(page) || location.pathname + location.search)
    } catch {
      // Some browsers refuse this for a file. Only a reload loses its place then.
    }
    draw()
    const moved = was.view !== page.view
    // On a phone the page itself scrolls: each panel starts at its top, and the map comes back where it was left.
    if (innerWidth <= PHONE && (moved || was.onMap !== page.onMap)) scrollTo(0, page.onMap ? mapAt : 0)
    if (moved) {
      one(".panel").scrollTop = 0
      intoView()
    }
    if (moved || was.onMap !== page.onMap) keepFocus()
  }

  const one = (selector: string) => app.querySelector<HTMLElement>(selector)!
  const tileOf = (id: string) => app.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)

  /** What had the focus can leave the page with the view: hand it on, never drop it. */
  function keepFocus() {
    const at = document.activeElement as HTMLElement | null
    const from = left
    left = undefined
    if (from === undefined && at && at !== document.body && at.isConnected && at.offsetParent !== null) return
    const map = innerWidth <= PHONE ? page.onMap : from === "mech"
    const to = map && page.at !== undefined ? tileOf(page.at) : one("#head")
    to?.focus({ preventScroll: true })
  }

  /** Bring the chosen mechanic into the map's window when it is outside it. */
  function intoView() {
    const pane = one(".pane")
    const at = page.view.k === "mech" ? spot(page.view.id) : undefined
    if (!at) return
    const { scrollTop, scrollLeft, clientHeight, clientWidth } = pane
    if (pane.scrollHeight > clientHeight + 4 && (at.middle < scrollTop + 20 || at.middle > scrollTop + clientHeight - 60))
      pane.scrollTop = at.middle - clientHeight / 2
    // The areas' names stay over the left edge, and the map begins a little inside its window.
    if (pane.scrollWidth > clientWidth + 4 && (at.left < scrollLeft + NAMES || at.right + INSET > scrollLeft + clientWidth))
      pane.scrollLeft = (at.left + at.right) / 2 + INSET - clientWidth / 2
  }

  // ── The lines between mechanics ───────────────────────────────────────────────────────────────────────────────────
  /** Where a tile stands, from the map's own corner. */
  function spot(id: string) {
    const tile = tileOf(id)
    if (!tile) return undefined
    const map = one(".grid")
    let [left, top] = [0, 0]
    for (let n: HTMLElement | null = tile; n && n !== map; n = n.offsetParent as HTMLElement | null) {
      left += n.offsetLeft
      top += n.offsetTop
    }
    const row = tile.closest<HTMLElement>(".row")!
    return {
      left,
      right: left + tile.offsetWidth,
      middle: Math.round(top + tile.offsetHeight / 2),
      top: row.offsetTop,
      end: row.offsetTop + row.offsetHeight,
    }
  }
  type Spot = NonNullable<ReturnType<typeof spot>>
  /** A line runs only where no tile is: down the gaps between columns, and along the edges between areas. */
  const wire = (a: Spot, b: Spot, nextColumn: boolean) => {
    const edge = a.top === b.top ? (a.middle - a.top < a.end - a.middle ? a.top : a.end) : b.top < a.top ? b.end : b.top
    return `M${a.right} ${a.middle}H${a.right + 7}${nextColumn ? "" : `V${edge}H${b.left - 7}`}V${b.middle}H${b.left}`
  }
  function connect() {
    const { view } = page
    let d = ""
    if (view.k === "mech" && one(".grid").offsetWidth > 500) {
      const g = layout()
      const at = spot(view.id)
      const join = (from: string, to: string, a?: Spot, b?: Spot) => {
        if (a && b) d += wire(a, b, g.depth[to] === g.depth[from]! + 1)
      }
      for (const n of g.M[view.id]?.needs ?? []) join(n, view.id, spot(n), at)
      for (const n of g.rev[view.id] ?? []) join(view.id, n, at, spot(n))
    }
    app.querySelector(".lines path")!.setAttribute("d", d)
  }

  // ── Drawing ───────────────────────────────────────────────────────────────────────────────────────────────────────
  /** Letters that fit across the map, for sharing the width between its columns. */
  function room() {
    const type = Math.min(14, Math.max(12, innerHeight * 0.005 + 8.6))
    const panel = innerWidth <= PHONE ? 0 : innerWidth > 1380 ? 372 : 340
    return Math.max(0, Math.round((innerWidth - panel - 46 - 90) / type / 0.475))
  }
  function layout(): Layout {
    const key = `${room()} ${page.pair ? `${JSON.stringify(page.pair)}${page.after}` : ""}`
    let g = layouts.get(key)
    if (!g) layouts.set(key, (g = layOut(P, room(), comparedOf(P, page.pair), page.after)))
    return g
  }
  function draw() {
    const g = layout()
    const shown: Shown = {
      P,
      g,
      after: page.after,
      all: page.all,
      q: page.q,
      ...(page.pair ? { pair: page.pair } : {}),
      ...(page.lit ? { lit: page.lit } : {}),
    }
    patch(app, [drawApp(shown)])
    connect()
  }

  function drawApp(s: Shown): Drawn {
    return h(
      "div",
      { class: `app ${page.onMap ? "at-map" : "at-panel"}` },
      header(s),
      phoneNav(s),
      key(s),
      h("div", { class: "body" }, map(s), panel(s)),
    )
  }

  function header({ P, pair, after }: Shown): Drawn {
    const c = changeOf(P, pair)
    const inGame = !pair || (after ? "since" in pair : !!c && c.on.length === 0)
    const tone = inGame ? "" : c ? " on" : " past"
    const search_ = (e: Event) => {
      const q = (e.target as HTMLInputElement).value
      const asks = q.trim().length > 1
      start_({ q, view: { k: asks ? "results" : page.pair ? "cmp" : "next" }, onMap: asks ? false : page.onMap })
    }
    const half = (isAfter: boolean, small: string, name: string) =>
      h(
        "div",
        { class: `side${isAfter === after ? " y" : ""}` },
        h(
          "button",
          { type: "button", class: "big_", "aria-pressed": String(isAfter === after), onclick: () => set({ after: isAfter }) },
          h("span", { class: "small_" }, small),
          h("span", { class: "name_" }, name),
        ),
      )
    const n = P.problems.length
    // Both sides' words share one place, so the header is as tall in Before as in After and the map stays put.
    const heads = pair ? [true, false] : [true]
    return h(
      "header",
      { class: `top${pair ? " vs" : ""}${tone}` },
      h(
        "div",
        { class: "who" },
        h("h1", {}, P.title),
        h(
          "div",
          { class: "strip" },
          heads.map((w) => {
            const [viewing, fresh] = headline(P, pair, w)
            return h(
              "p",
              { class: pair && w !== after ? "hid" : "" },
              h("strong", {}, viewing),
              " ",
              h("span", {}, fresh),
              !pair && " ",
              !pair &&
                h("button", { type: "button", class: "lk about", onclick: () => go({ view: { k: "check" } }) }, "What the check covers"),
            )
          }),
        ),
      ),
      !!pair &&
        h(
          "div",
          { class: "cmp", role: "group", "aria-label": "The two versions compared" },
          sidesOf(P, pair).map(([small, name], i) => half(i === 1, small, name)),
        ),
      !!pair &&
        h(
          "button",
          { type: "button", class: "leave", onclick: () => start_({ pair: undefined, after: true, view: { k: c ? "changes" : "next" } }) },
          "Stop comparing",
        ),
      n > 0 &&
        h(
          "button",
          { type: "button", class: `trouble${inGame ? "" : " hid"}`, onclick: () => go({ view: { k: "wrong" } }) },
          `${some(n, "thing disagrees", "things disagree")} with the code`,
        ),
      h(
        "label",
        { class: "find" },
        h("span", { class: "unseen" }, "Find a mechanic by name or by what it does"),
        h("input", { type: "search", value: page.q, oninput: search_, placeholder: "Find by name or by what it does" }),
      ),
    )
  }

  const tabs = (s: Shown): [string, boolean, Partial<Look>][] => {
    const c = changeOf(s.P, s.pair)
    const { k } = page.view
    return [
      ["Next", k === "next", { view: { k: "next" } }],
      [`Changes ${s.P.changes.length}`, k === "changes" || (k === "cmp" && !!c), { view: { k: "changes" } }],
      ...(s.P.since
        ? [
            ["Compare", k === "cmp" && !c, { view: { k: "cmp" }, ...(s.pair ? {} : { pair: { since: true }, after: true }) }] as [
              string,
              boolean,
              Partial<Look>,
            ],
          ]
        : []),
    ]
  }
  function phoneNav(s: Shown): Drawn {
    const button = (name: string, on: boolean, onclick: () => void) =>
      h("button", { type: "button", class: on ? "y" : "", "aria-current": on ? "page" : undefined, onclick }, name)
    return h(
      "nav",
      { class: "phone seg", "aria-label": "Pages" },
      button("The game", page.onMap, () => set({ onMap: true })),
      tabs(s).map(([name, on, to]) => button(name.replace(/ \d+$/, ""), !page.onMap && on, () => start_(to))),
    )
  }

  function key({ P, g, pair }: Shown): Drawn {
    const D = comparedOf(P, pair)
    const count = (lit: Lit) => {
      if (!D) return String(inState(g, lit).length)
      const [was, is] = [D.before, D.after].map(
        (over) => Object.values(side(P, over)).filter((m) => (lit === "gaps" ? hasGap(m) : m.state === lit)).length,
      )
      return was === is ? String(is) : `${was} → ${is}`
    }
    const move = (e: KeyboardEvent) => {
      const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]
      const from = (e.target as HTMLElement).closest<HTMLElement>("[data-lit]")
      if (!by || !from) return
      e.preventDefault()
      const all = [...app.querySelectorAll<HTMLElement>("[data-lit]")]
      const to = all[(all.indexOf(from) + by + all.length) % all.length]!
      page.keyAt = to.dataset["lit"] as Lit
      draw()
      to.focus()
    }
    return h(
      "div",
      { class: "key", role: "toolbar", "aria-label": "Light up mechanics by state", onkeydown: move },
      (Object.keys(LITS) as Lit[]).map((lit) => {
        const on = page.lit === lit
        const toggle = () =>
          start_(on ? { view: { k: page.pair ? "cmp" : "next" }, onMap: page.onMap } : { lit, view: { k: "results" }, onMap: page.onMap })
        return h(
          "button",
          {
            type: "button",
            class: on ? "y" : "",
            "data-lit": lit,
            tabindex: lit === (page.lit ?? page.keyAt) ? "0" : "-1",
            "aria-pressed": String(on),
            onclick: toggle,
          },
          h("span", { class: `sw ${lit === "gaps" ? "s-live gap" : `s-${lit}`}`, "aria-hidden": "true" }),
          h("span", {}, LITS[lit][0]),
          h("strong", {}, count(lit)),
        )
      }),
    )
  }

  function map(s: Shown): Drawn {
    const { P, g, pair, after } = s
    const D = comparedOf(P, pair)
    const legend = !!D && [
      D.still.length > 0 &&
        h(
          "span",
          { class: "lgi" },
          h("span", { class: "sk", "aria-hidden": "true" }, "!"),
          h("strong", {}, "Code changed, description didn’t"),
        ),
      ...(
        [
          [
            "big",
            D.stated.some((t) => t.how !== "words") || D.appeared.length > 0 || Object.keys(D.flipped).length > 0
              ? "New state, or at least 10% of the changed lines"
              : "At least 10% of the changed lines",
          ],
          ["small", "Under 10%"],
          ["may", "Might be affected"],
        ] as const
      ).map(([mark, words]) => h("span", { class: "lgi" }, h("span", { class: `sw ${mark}`, "aria-hidden": "true" }), words)),
    ]
    const rule = h("span", { class: "rule", "aria-hidden": "true" })
    return h(
      "main",
      { class: "pane" },
      h(
        "div",
        { class: "strip" },
        h(
          "div",
          { class: `axis${D && after ? " hid" : ""}`, style: `min-width:${g.wide * 104 - 14}px;max-width:${g.wide * 236 - 14}px` },
          h("span", {}, "Needs nothing"),
          rule,
          h("span", {}, "What a mechanic needs is always to its left"),
          rule,
          h("span", {}, "Builds on the most"),
        ),
        !!legend && h("div", { class: `axis lg${after ? "" : " hid"}` }, legend),
      ),
      h(
        "div",
        {
          class: "grid",
          role: "group",
          "aria-label": "The map. Move between mechanics with the arrow keys",
          onkeydown: arrows,
          style: `min-width:${NAMES + g.wide * 104}px;max-width:${NAMES + g.wide * 236}px`,
        },
        h("svg", { class: "lines", "aria-hidden": "true" }, h("path", {})),
        rows(s),
      ),
    )
  }

  function rows(s: Shown): Drawn[] {
    const { P, g, pair, after, lit } = s
    const D = comparedOf(P, pair)
    const c = changeOf(P, pair)
    const on = !!D && after
    const found = page.view.k === "results" ? new Set(lit ? inState(g, lit) : search(P, g, page.q).ids) : undefined
    const chosen = page.view.k === "mech" && g.M[page.view.id] ? page.view.id : undefined
    const near = new Set(chosen ? [...g.M[chosen]!.needs, ...g.rev[chosen]!] : [])
    const linked = new Set(chosen ? [...reach(chosen, (n) => g.M[n]?.needs ?? []), ...reach(chosen, (n) => g.rev[n] ?? [])] : [])
    const numbers = new Map(
      page.view.k === "next" && !D ? P.roadmap.flatMap((r) => (r.id !== undefined ? [[r.id, r.number] as const] : [])) : [],
    )
    const inOrder = Object.keys(P.areas).flatMap((a) => g.ids.filter((id) => g.M[id]!.area === a))
    const stop = chosen ?? (page.at !== undefined && g.M[page.at] ? page.at : inOrder[0])
    const past = !!pair && !("since" in pair && after) && !c
    const wrong = new Set(past ? [] : P.problems.map((p) => p.id).filter((id) => !(c && on && D.stated.some((t) => t.id === id))))

    const tile = (id: string): Drawn => {
      const m = g.M[id]!
      const mark = on ? D.mark[id] : undefined
      const stated = on ? D.stated.find((t) => t.id === id) : undefined
      const quiet = chosen ? id !== chosen && !linked.has(id) : found && found.size > 0 ? !found.has(id) : on ? !mark : false
      const still = on && !m.gone && !quiet && D.still.includes(id)
      const number = numbers.get(id)
      const edges = near.has(id) || (found?.has(id) && (!lit || m.state === "cut"))
      // A tile that isn't there keeps the room its marks take, or its name could need a line less and move the others.
      const look = m.gone
        ? `none${hasGap(m) ? " r-gap" : ""}${m.state === "idea" ? " r-idea" : ""}`
        : [swatchOf(m), quiet ? "q" : id === chosen ? "sel" : [mark, edges && "near"].filter(Boolean).join(" ")].join(" ")
      const told =
        !!D &&
        (D.stated.some((t) => t.id === id && !(t.how === "words" && !t.edited!.includes("text"))) ||
          D.appeared.includes(id) ||
          !!D.flipped[id] ||
          D.plans.includes(id))
      const tag = m.gone
        ? m.gone === "out"
          ? "Removed"
          : "Not there yet"
        : stated?.how === "added"
          ? "Added"
          : stated?.how === "state"
            ? `${LITS[stated.was!][0]} → ${LITS[m.state][0]}`
            : stated?.edited?.includes("text")
              ? "Text rewritten"
              : on && D.appeared.includes(id)
                ? "New"
                : on && D.flipped[id]
                  ? `Switched ${D.flipped[id]}`
                  : on && D.plans.includes(id)
                    ? "Plan edited"
                    : told
                      ? "\u00a0"
                      : "" // The same height in Before as in After.
      const says = [
        m.name,
        m.gone ? tag.toLowerCase() : LITS[m.state][0],
        !m.gone && tag.trim().toLowerCase(),
        !m.gone && hasGap(m) && "has known gaps",
        number !== undefined && `number ${number} on the roadmap`,
        mark === "may"
          ? "might be affected"
          : mark && D!.size[id] && `its code is ${percent(share(D!.size[id].share, D!.lines))} of the change`,
        still && "its description didn’t change",
        wrong.has(id) && "disagrees with the code",
        near.has(id) && `${g.M[chosen!]!.needs.includes(id) ? "needed by" : "relies on"} ${g.M[chosen!]!.name}`,
      ]
      return h(
        "button",
        {
          key: id,
          type: "button",
          class: `t ${look}${wrong.has(id) ? " bad" : ""}${number !== undefined ? " n" : ""}`,
          "data-id": id,
          tabindex: id === stop ? "0" : "-1",
          "aria-label": says.filter(Boolean).join(", "),
          "aria-pressed": String(id === chosen),
          onclick: () => follow({ mech: id }),
        },
        number !== undefined && h("span", { class: "num" }, String(number)),
        still && h("span", { class: "sk", "aria-hidden": "true" }, "!"),
        h("span", { class: "nm" }, m.name),
        tag !== "" && h("span", { class: "tg" }, tag),
      )
    }

    const columns = `grid-template-columns:${NAMES}px ${g.widths.map((w) => `minmax(0,${w + 3}fr)`).join(" ")}`
    return Object.entries(P.areas).map(([area, name]) => {
      const all = g.ids.filter((id) => g.M[id]!.area === area)
      const there = all.filter((id) => !g.M[id]!.gone)
      const undone = there.filter((id) => !["live", "cut"].includes(g.M[id]!.state)).length
      const gaps = there.filter((id) => hasGap(g.M[id]!)).length
      const sum =
        there.length === 0
          ? "Nothing here yet"
          : [undone > 0 && `${undone} not live`, gaps > 0 && `${gaps} with gaps`].filter(Boolean).join(", ") || "All live"
      return h(
        "section",
        { key: area, class: "row", "aria-label": name, style: columns },
        h("div", { class: "area" }, h("h2", {}, name), h("p", { class: there.length === 0 ? "nil" : "" }, sum)),
        Array.from({ length: g.wide }, (_, k) => all.filter((id) => g.depth[id] === k)).map((ids) =>
          h("div", { class: `cell${ids.length > 0 ? "" : " none"}` }, ids.map(tile)),
        ),
      )
    })
  }

  /** The nearest tile in an arrow's direction; one straight ahead before one off to the side. */
  function arrows(e: KeyboardEvent) {
    const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[
      e.key
    ]
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-id]")
    if (!step || !from) return
    e.preventDefault()
    const a = spot(from.dataset["id"]!)!
    let best: { id: string; far: number } | undefined
    for (const id of layout().ids) {
      const b = spot(id)
      if (!b || id === from.dataset["id"]) continue
      const [dx, dy] = [b.left - a.left, b.middle - a.middle]
      const along = dx * step[0] + dy * step[1]
      const far = along + (Math.abs(dx * step[1]) + Math.abs(dy * step[0])) * 3
      if (along > 4 && (!best || far < best.far)) best = { id, far }
    }
    if (!best) return
    page.at = best.id
    draw()
    tileOf(best.id)!.focus()
  }

  function panel(s: Shown): Drawn {
    const p = panelOf(s, page.view)
    const { k } = page.view
    const deep = k === "mech" || k === "wrong" || k === "check" || (k === "cmp" && (page.past.length > 0 || !!changeOf(s.P, s.pair)))
    return h(
      "aside",
      { class: "panel", "aria-label": "Details" },
      h(
        "div",
        { class: "tabs" },
        deep && h("button", { type: "button", onclick: back }, "← Back"),
        tabs(s).map(([name, on, to]) =>
          h(
            "button",
            {
              type: "button",
              class: `desk${on && !(k === "cmp" && name !== "Compare") ? " y" : ""}`,
              "aria-current": on ? "page" : undefined,
              onclick: () => start_(to),
            },
            name,
          ),
        ),
      ),
      h(
        "div",
        { "aria-live": page.onMap && innerWidth <= PHONE ? "off" : "polite" },
        h("h2", { id: "head", tabindex: "-1" }, p.title),
        !!p.meta &&
          h("p", { class: "meta" }, !!p.swatch && h("span", { class: `sw ${p.swatch}`, "aria-hidden": "true" }), h("span", {}, p.meta)),
      ),
      h("div", { class: "groups" }, p.groups.map(group)),
    )
  }

  const bit = (b: Bit): Drawn =>
    "x" in b
      ? h("span", { class: [b.bold && "b", b.code && "c", b.hit && "hit"].filter(Boolean).join(" ") || undefined }, b.x)
      : "go" in b
        ? h("button", { type: "button", class: "lk", onclick: () => follow(b.go) }, b.k)
        : h("a", { href: b.href, target: "_blank", rel: "noreferrer" }, b.k)

  const group = (g: Group): Drawn =>
    h(
      "section",
      { class: ["g", g.half && "half", g.look && `g-${g.look}`].filter(Boolean).join(" ") },
      !!g.title && h("h3", {}, !!g.swatch && h("span", { class: `sw ${g.swatch}`, "aria-hidden": "true" }), h("span", {}, g.title)),
      g.text?.map((t) => h("p", {}, t.map(bit))),
      !!g.flag && h("p", { class: "fl" }, h("span", { class: "sk", "aria-hidden": "true" }, "!"), h("span", {}, g.flag)),
      !!g.points?.length &&
        h(
          "ul",
          { class: "dots" },
          g.points.map((t) => h("li", {}, t.map(bit))),
        ),
      !!g.rows?.length &&
        h(
          "ul",
          {},
          g.rows.map((r) => h("li", {}, row(r))),
        ),
      !!g.quote && h("p", { class: "quote" }, g.quote.map(bit)),
      !!g.more && h("button", { type: "button", class: "lk more", onclick: () => follow(g.more!.go) }, g.more.words),
      !!g.end && h("p", { class: "end" }, g.end),
    )

  const row = (r: Row): Drawn =>
    h(
      r.go ? "button" : "div",
      { class: `r${r.go ? "" : " still"}`, ...(r.go ? { type: "button", onclick: () => follow(r.go!) } : {}) },
      !!r.num && h("strong", { class: "no" }, r.num),
      !!r.swatch && h("span", { class: `sw ${r.swatch}`, "aria-hidden": "true" }),
      h(
        "span",
        { class: "in" },
        h(
          "span",
          { class: "nr" },
          h("span", { class: "in" }, r.name),
          !!r.still && h("span", { class: "sk", role: "img", "aria-label": "Description not changed" }, "!"),
          r.percent !== undefined && h("span", { class: "pct" }, percent(Math.round(r.percent))),
        ),
        !!r.note && h("span", { class: "note" }, r.note),
        !!r.sub && h("span", { class: "sub" }, r.sub),
        r.percent !== undefined &&
          h(
            "span",
            { class: "trk", "aria-hidden": "true" },
            h("span", { class: "bar", style: `width:${Math.max(1, Math.round(r.percent * 10) / 10)}%` }),
          ),
      ),
    )

  draw()
  intoView()
  new ResizeObserver(connect).observe(one(".grid"))
  addEventListener("resize", draw)
  document.fonts.ready.then(draw, () => {})
}

/** The words above the map: what is shown, and how fresh it is. */
export function headline(P: Overview, pair: Pair | undefined, after: boolean, now = Date.now()): [string, string] {
  const c = changeOf(P, pair)
  const step = stepOf(P, pair)
  if (c && after)
    return [
      `With #${c.number}, which isn’t in the game.`,
      c.on.length > 0 ? "In blue, what it adds to those it builds on." : "In blue, what it changes.",
    ]
  if (c && c.on.length > 0) return [`With ${c.on.map((n) => `#${n}`).join(" and ")}, which it builds on.`, ""]
  if (step)
    return [
      `The game on ${day(step.at)}, ${after ? "after" : "before"} ${step.number !== undefined ? `#${step.number}` : "this"} went in.`,
      after ? "In blue, what it changed." : step.compared.told ? "" : "The states shown are mostly today’s.",
    ]
  if (pair && "since" in pair && !after)
    return [`The game on ${day(P.since!.at)}.`, P.since!.compared.told ? "" : "The states shown are mostly today’s."]
  if (pair && after) return ["The game as it is now.", `In blue, what changed since ${day(P.since!.at)}.`]
  const old = Math.floor((now - Date.parse(P.made)) / DAY)
  const read =
    P.stale !== undefined
      ? `It may be out of date: ${P.stale}.`
      : old >= 1
        ? `This page was made ${some(old, "day", "days")} ago. Make it again to see what has gone in since.`
        : `Read ${day(P.made) === day(P.main.at) ? "" : `${day(P.made)}, `}${clock(P.made)}.`
  return ["The game as it is now.", `In ${P.main.name} since ${day(P.main.at)}, ${clock(P.main.at)}. ${read}`]
}

/** What stands on the two buttons, Before and After. */
export function sidesOf(P: Overview, pair: Pair): [small: string, name: string][] {
  const c = changeOf(P, pair)
  if (c)
    return [
      ["Before", c.on.length > 0 ? "What it builds on" : "Now"],
      ["After", `#${c.number}`],
    ]
  const step = stepOf(P, pair)
  if (step)
    return [
      ["Before", `Without ${step.number !== undefined ? `#${step.number}` : "it"}`],
      ["After", `With ${step.number !== undefined ? `#${step.number}` : "it"}`],
    ]
  return [
    [P.since!.looked ? "Before, last looked" : "Before", brief(P.since!.at)],
    ["After", "Now"],
  ]
}

/** Where the page opens, from the end of its address, so that a reload and a bookmark keep their place. */
export function opening(P: Overview, hash: string): Look {
  const at: Look = { view: { k: "next" }, after: true, q: "", onMap: true }
  const words = new URLSearchParams(hash.replace(/^#/, ""))
  const change = Number(words.get("change"))
  const step = words.get("step") ?? ""
  const pair: Pair | undefined = P.changes.some((c) => c.number === change)
    ? { change }
    : P.steps.some((s) => s.id === step)
      ? { step }
      : words.has("since") && P.since
        ? { since: true }
        : undefined
  const id = words.get("mechanic")
  const view = words.get("view")
  if (pair) Object.assign(at, { pair, view: { k: "cmp" }, onMap: false })
  if (id !== null && layOut(P, 0, comparedOf(P, pair)).M[id]) return { ...at, view: { k: "mech", id }, onMap: false }
  if (words.get("find")) return { ...at, q: words.get("find")!, view: { k: "results" }, onMap: false }
  if (view === "changes" || view === "check") return { ...at, view: { k: view }, onMap: false }
  return at
}
export function hashOf(at: Look): string {
  const words = new URLSearchParams()
  if (at.pair && "change" in at.pair) words.set("change", String(at.pair.change))
  if (at.pair && "step" in at.pair) words.set("step", at.pair.step)
  if (at.pair && "since" in at.pair) words.set("since", "")
  if (at.view.k === "mech") words.set("mechanic", at.view.id)
  if (at.view.k === "results" && at.q) words.set("find", at.q)
  if (at.view.k === "changes" || at.view.k === "check") words.set("view", at.view.k)
  const all = words.toString()
  return all === "" ? "" : `#${all}`
}
