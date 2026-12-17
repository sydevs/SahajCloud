/**
 * JSON-LD for an atlas route, in a form safe to drop into a
 * `<script type="application/ld+json">` on somebody else's page.
 *
 * **The producer escapes, not the consumers.** A WordPress template (markup that
 * skips `wp_kses`) and a Vike SSR response echo this raw, and an HTML parser ends
 * a `<script>` at the first `</script` or opens a comment at `<!--`, so a
 * CMS-authored title carrying either escapes into the host's document. The widget's
 * sink is inert only by accident — helmet's `innerHTML` on a detached script never
 * parses as markup (sydevs/SahajAtlasWeb `.claude/reports/101-update-deps.md`).
 */

/** U+2028 LINE SEPARATOR, named because it is invisible in an editor. */
const LINE_SEPARATOR = ' '
/** U+2029 PARAGRAPH SEPARATOR, likewise. */
const PARAGRAPH_SEPARATOR = ' '

/**
 * Serialize a value as JSON that cannot terminate or comment out the `<script>`
 * element it is embedded in.
 *
 * `<` alone would cover both `</script` and `<!--`; `>` and `&` go too, `&` because
 * it closes off the `&lt;`-decoding paths some template layers add. U+2028 and
 * U+2029 are escaped for a consumer that inlines this into a script rather than
 * parsing it as data: JSON permits them raw, ECMAScript once read them as line
 * terminators. Each replacement is a valid JSON escape for the same character, so
 * the output parses deep-equal to the input; `undefined` collapses to `"null"`.
 */
export function jsonLdEscape(value: unknown): string {
  return (JSON.stringify(value) ?? 'null')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .split(LINE_SEPARATOR)
    .join('\\u2028')
    .split(PARAGRAPH_SEPARATOR)
    .join('\\u2029')
}

/** A schema.org node. Loose by design — the shapes built below are the contract. */
export type JsonLdNode = Record<string, unknown>

/**
 * Drop `undefined`, `null`, `''` and empty arrays from a node.
 *
 * Structured-data validators warn on an empty property, and half the fields
 * here are genuinely optional on an Atlas record (a venue with no post code, an
 * event with no description). Omitting is the correct expression of "we don't
 * know this"; an empty string is a claim that it is blank.
 */
export function compactNode(node: JsonLdNode): JsonLdNode {
  const out: JsonLdNode = {}
  for (const [key, value] of Object.entries(node)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    out[key] = value
  }
  return out
}

/** The one `@context`-bearing document a consumer embeds. */
export type JsonLdGraph = { '@context': string; '@graph': JsonLdNode[] }

/** One rung of a breadcrumb trail: a name and the canonical URL it points at. */
export interface BreadcrumbRung {
  name: string
  url: string | null
}

/**
 * A schema.org `BreadcrumbList` over a region ancestry, or `null` when there is
 * nothing to describe — fewer than two rungs is a trail of one page, which says
 * nothing a crawler doesn't already know.
 *
 * `item` is omitted on a rung whose canonical could not be resolved, which is
 * the shape Google documents for an unlinkable element — better than pointing
 * it at a URL we refused to publish.
 */
export function breadcrumbList(rungs: readonly BreadcrumbRung[]): JsonLdNode | null {
  if (rungs.length < 2) return null
  return {
    '@type': 'BreadcrumbList',
    itemListElement: rungs.map((rung, index) =>
      compactNode({
        '@type': 'ListItem',
        position: index + 1,
        name: rung.name,
        item: rung.url ?? undefined,
      }),
    ),
  }
}

/**
 * Wrap nodes into the single `@context`-bearing document a consumer embeds.
 *
 * Always a `@graph`, even for one node: a consumer sees one shape whatever the
 * route resolved to, and adding a second node later doesn't change the envelope.
 */
export function jsonLdGraph(nodes: readonly (JsonLdNode | null)[]): JsonLdGraph {
  return {
    '@context': 'https://schema.org',
    '@graph': nodes.filter((node): node is JsonLdNode => node !== null),
  }
}
