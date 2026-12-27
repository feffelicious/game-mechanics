/** Just enough to draw the page again after each click without losing the focus, the caret or where a list was scrolled. */

export type Props = Record<string, string | number | boolean | undefined | ((e: never) => void)>
export type Drawn = { tag: string; props: Props; kids: (Drawn | string)[] }
type Kid = Drawn | string | false | undefined | Kid[]

/** An element. Falsy children are left out, so `ok && h(...)` works. `key` keeps an element with its thing as lists change. */
export function h(tag: string, props: Props = {}, ...kids: Kid[]): Drawn {
  const flat = (k: Kid): (Drawn | string)[] => (Array.isArray(k) ? k.flatMap(flat) : k === false || k === undefined || k === "" ? [] : [k])
  return { tag, props, kids: kids.flatMap(flat) }
}

const SVG = "http://www.w3.org/2000/svg"
const drawnAs = new WeakMap<Node, Drawn>()

function fill(el: Element, next: Drawn) {
  const was = drawnAs.get(el)?.props ?? {}
  let selectValue: string | undefined
  for (const name of new Set([...Object.keys(was), ...Object.keys(next.props)])) {
    const value = next.props[name]
    if (name === "key") continue
    if (name.startsWith("on")) (el as unknown as Record<string, unknown>)[name] = value ?? null
    else if (name === "value") {
      if (el.tagName === "SELECT") selectValue = value === undefined ? "" : String(value)
      else if (el.tagName === "OPTION") el.setAttribute("value", value === undefined ? "" : String(value))
      else if ((el as HTMLInputElement).value !== value) (el as HTMLInputElement).value = String(value)
    } else if (name === "checked") {
      if ((el as HTMLInputElement).checked !== Boolean(value)) (el as HTMLInputElement).checked = Boolean(value)
    } else if (value === was[name]) continue
    else if (value === undefined || value === false) el.removeAttribute(name)
    else el.setAttribute(name, value === true ? "" : String(value))
  }
  drawnAs.set(el, next)
  patch(el, next.kids)
  if (selectValue !== undefined) {
    const sel = el as HTMLSelectElement
    if (sel.value !== selectValue || sel.selectedIndex < 0) sel.value = selectValue
  }
}

/** Make `parent` hold `kids`, keeping every element that is still there. */
export function patch(parent: Element, kids: (Drawn | string)[]) {
  const old = [...parent.childNodes]
  const keyed = new Map(
    old.flatMap((n) => (drawnAs.get(n)?.props["key"] !== undefined ? [[drawnAs.get(n)!.props["key"], n] as const] : [])),
  )
  const used = new Set<Node>()
  const nodes = kids.map((kid, i): Node => {
    const key = typeof kid === "string" ? undefined : kid.props["key"]
    const at = key !== undefined ? keyed.get(key) : old[i]
    const was = at && drawnAs.get(at)
    if (typeof kid === "string") {
      const text = at && at.nodeType === 3 && !used.has(at) ? at : document.createTextNode("")
      if (text.nodeValue !== kid) text.nodeValue = kid
      used.add(text)
      return text
    }
    const same = at && was && !used.has(at) && was.tag === kid.tag && was.props["key"] === key
    const el = same
      ? (at as Element)
      : kid.tag === "svg" || kid.tag === "path"
        ? document.createElementNS(SVG, kid.tag)
        : document.createElement(kid.tag)
    used.add(el)
    fill(el, kid)
    return el
  })
  for (const n of old) if (!used.has(n)) n.parentNode?.removeChild(n)
  nodes.forEach((n, i) => {
    if (parent.childNodes[i] !== n) parent.insertBefore(n, parent.childNodes[i] ?? null)
  })
}
