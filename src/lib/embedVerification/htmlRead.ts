/**
 * Linear readers over a stranger's HTML, shared by the readiness marker and
 * the SEO checks.
 *
 * ⚠ **Every reader finds a tag first and reads its attributes from that slice
 * alone.** This is a stranger's page of up to a megabyte, read on our event
 * loop, and one regex spanning tag and attribute backtracked for seconds on a
 * crafted page — synchronously, so no deadline could stop it.
 */

/** Each `<name …>` tag, as a slice of its own, with the index just past it. */
export function* tags(html: string, name: string): Generator<{ tag: string; end: number }> {
  const starts = new RegExp(`<${name}\\b`, 'gi')
  for (let match = starts.exec(html); match; match = starts.exec(html)) {
    const close = html.indexOf('>', match.index)
    const end = close === -1 ? html.length : close + 1
    yield { tag: html.slice(match.index, end), end }
    starts.lastIndex = end
  }
}

/** Each `<name>…</name>` element's opening tag and raw text, stopping at the first unclosed one. */
export function* elements(html: string, name: string): Generator<{ tag: string; text: string }> {
  const starts = new RegExp(`<${name}\\b`, 'gi')
  const closes = new RegExp(`</${name}\\s*>`, 'gi')
  for (let match = starts.exec(html); match; match = starts.exec(html)) {
    const open = html.indexOf('>', match.index)
    if (open === -1) return
    closes.lastIndex = open + 1
    const close = closes.exec(html)
    // Nothing later closes either, so searching again from each would be quadratic.
    if (!close) return
    yield { tag: html.slice(match.index, open + 1), text: html.slice(open + 1, close.index) }
    // Past the close: a script's text may spell `<script` without opening one.
    starts.lastIndex = closes.lastIndex
  }
}

/** One attribute's value from one tag. `\s` before the name, so `data-lang` is not `lang`. */
export function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return match ? (match[1] ?? match[2] ?? match[3]) : null
}

/** The first `<name …>` tag's attribute, or `null` — the shape a one-tag document fact wants. */
export function firstAttribute(html: string, name: string, attr: string): string | null {
  const first = tags(html, name).next().value
  return first ? attribute(first.tag, attr) : null
}
