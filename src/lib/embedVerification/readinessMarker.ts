import type { JSONSchema4 } from 'json-schema'

import type { RoutingMode } from '@/lib/clients/canonical'
import { isHomeRoute, isPageBase, ROUTING_MODES } from '@/lib/clients/canonical'
import { isValidLocale } from '@/lib/locales'
import type { ReadinessMarker } from '@/payload-types'

import { firstAttribute } from './htmlRead'

/**
 * Reading the widget's readiness marker out of a rendered page.
 *
 * The cross-repo contract (sydevs/SahajAtlasWeb#153, `src/lib/readiness.ts` there): once the widget
 * has genuinely mounted, it writes a JSON payload to `data-sahaj-atlas-ready` on `<html>`.
 *
 * **What this proves, precisely.** It detects an embed that is *installed but not working* — the
 * case a report can never reveal, because the report is sent by the same widget whose health is in
 * question. It does **not** prove the page is honest: the attribute carries no nonce, and any host
 * that can run our script can hand-write it. The trust boundary stays the service's domain, server
 * side. What it does buy against a *third party* holding a stolen key is real, though: they can
 * claim a mount on the client's domain in a report, but they cannot make that domain serve a
 * marker they control.
 */

/** The attribute the widget writes. Changing it is a cross-repo break. */
export const READY_ATTR = 'data-sahaj-atlas-ready'

/** What a routing probe waits for: the marker at all, whatever it says. */
export const READY_ATTR_SELECTOR = `[${READY_ATTR}]`

/**
 * What a mount verification waits for: the marker carrying its `tooSmall` key.
 *
 * ⚠ **The key, not the attribute.** The widget attests the mount before its lazy inline view has
 * measured the element's box, so a render that waited on the attribute alone would usually sample
 * the page before the box is known — and an absent `tooSmall` would then be read as an embed that
 * fits. A widget older than contract v3 never writes the key, so it times out as `marker-absent`.
 *
 * The routing probe keeps waiting on {@link READY_ATTR_SELECTOR}: it asks only whether the host
 * serves the widget under the mount's subtree, and the element's size says nothing about that.
 */
export const READY_FIT_SELECTOR = `html[${READY_ATTR}*='"tooSmall"']`

/**
 * What the marker attests, generated into `payload-types.ts` as `ReadinessMarker`.
 *
 * ⚠ **A wire shape, not a column.** Nothing stores the marker, so this reaches no validator —
 * `typescript.schema` in `src/payload.config.ts` injects it, and `generate:types` is what writes
 * the interface. That file is the one SahajAtlasWeb already syncs (`contractSync`), so declaring
 * the shape here leaves the widget's copy and ours one copy instead of two hand-written halves
 * that drift a release apart.
 *
 * Raw JSON Schema rather than Zod, for the reason `canonicalVerificationSchema` is:
 * `routing` is an `enum` spliced from {@link ROUTING_MODES}.
 */
export const readinessMarkerSchema: JSONSchema4 = {
  title: 'ReadinessMarker',
  type: 'object',
  additionalProperties: false,
  required: ['v', 'routing', 'topLevel', 'urlWritable'],
  properties: {
    v: {
      type: 'number',
      description: "Contract version of this JSON's shape — stored as `widgetVersion`.",
    },
    routing: { enum: [...ROUTING_MODES] },
    topLevel: { type: 'boolean' },
    urlWritable: { type: 'boolean' },
    tooSmall: {
      description:
        "The element's box, in whole pixels, while it is too small for the inline atlas to browse in; `null` while it fits, and **absent** until the widget has measured it.",
      anyOf: [
        {
          type: 'object',
          additionalProperties: false,
          required: ['width', 'height'],
          properties: { width: { type: 'number' }, height: { type: 'number' } },
        },
        { type: 'null' },
      ],
    },
    locale: {
      type: 'string',
      description:
        'The language the widget runs in, as a SahajCloud locale code (`pt-BR`). Absent from a widget older than sydevs/SahajAtlasWeb#667.',
    },
    base: {
      type: ['string', 'null'],
      description:
        "The prefix the path router uses, with no trailing slash (`''` at the site root); `null` when the widget is not path-routing.",
    },
    home: {
      type: ['string', 'null'],
      description:
        "The embed's home view as its script names it (`home`, or the old `atlas`); `null` when the script names none.",
    },
  },
}

/** The marker's page-identity keys, each kept only when well-formed — a stray value says nothing. */
function parsePageIdentity(
  marker: Record<string, unknown>,
): Pick<ReadinessMarker, 'locale' | 'base' | 'home'> {
  const { locale, base, home } = marker
  return {
    ...(typeof locale === 'string' && isValidLocale(locale) && { locale }),
    ...((base === null || isPageBase(base)) && { base }),
    ...((home === null || isHomeRoute(home)) && { home }),
  }
}

/**
 * The marker's `tooSmall`, keeping only a box whose sides are finite numbers.
 *
 * Anything else reads as `undefined` — unmeasured — including a half-written box. A malformed
 * field is no evidence about the element's size, and the whole marker stays usable: the mount
 * either booted or it did not, which is what the other three fields answer.
 */
function parseTooSmall(value: unknown): ReadinessMarker['tooSmall'] | undefined {
  if (value === null) return null
  if (typeof value !== 'object') return undefined

  const { width, height } = value as Record<string, unknown>
  if (typeof width !== 'number' || !Number.isFinite(width)) return undefined
  if (typeof height !== 'number' || !Number.isFinite(height)) return undefined
  return { width, height }
}

/** The named entities an HTML serializer writes. `&amp;` is applied last — see below. */
const NAMED_ENTITIES: Record<string, string> = {
  '&quot;': '"',
  '&lt;': '<',
  '&gt;': '>',
  '&apos;': "'",
}

/** A numeric reference as its character, or left as written when no character has that number. */
const codePoint = (entity: string, code: number): string =>
  code <= 0x10ffff ? String.fromCodePoint(code) : entity

/**
 * Decode the entities a host's template escaped on the way out.
 *
 * ⚠ **One decoder, because two disagreed.** The SEO checks (#1055) compare a
 * whole `<title>`, and `Don't` comes back as `Don&#x27;t` from one serializer
 * and `Don&#39;t` from another — a decoder missing either reports a correct
 * page as wrong, and puts it on a manager's list.
 *
 * `&amp;` is decoded **last**, so `&amp;lt;` yields `&lt;` rather than `<`. A
 * comparison, never a sanitizer: nothing it returns is re-emitted as markup.
 */
export function decodeEntities(raw: string): string {
  return (
    raw
      .replace(
        /&(?:quot|lt|gt|apos);/gi,
        (entity) => NAMED_ENTITIES[entity.toLowerCase()] ?? entity,
      )
      // ⚠ Guarded: `fromCodePoint` throws past U+10FFFF, and the page is a stranger's.
      .replace(/&#(\d+);/g, (entity, code: string) => codePoint(entity, Number(code)))
      .replace(/&#x([0-9a-f]+);/gi, (entity, code: string) => codePoint(entity, parseInt(code, 16)))
      .replace(/&amp;/g, '&')
  )
}

/**
 * The marker in `html`, or `null` when it is absent or unusable.
 *
 * Unusable counts as absent on purpose: a marker we cannot parse tells us nothing about whether the
 * widget booted, and treating a malformed one as success would let a broken deploy verify itself.
 */
export function parseReadinessMarker(html: string): ReadinessMarker | null {
  // Only the document's first `<html` tag, so markup later in the page cannot introduce one.
  const raw = firstAttribute(html, 'html', READY_ATTR)
  if (!raw) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(decodeEntities(raw))
  } catch {
    return null
  }

  if (typeof parsed !== 'object' || parsed === null) return null
  const marker = parsed as Record<string, unknown>

  const routing = marker.routing
  if (typeof routing !== 'string' || !(ROUTING_MODES as readonly string[]).includes(routing)) {
    return null
  }

  const tooSmall = parseTooSmall(marker.tooSmall)

  return {
    v: typeof marker.v === 'number' ? marker.v : 0,
    routing: routing as RoutingMode,
    topLevel: marker.topLevel === true,
    urlWritable: marker.urlWritable === true,
    // Spread, so an unmeasured box leaves the key off rather than carrying `undefined` into it.
    ...(tooSmall !== undefined && { tooSmall }),
    ...parsePageIdentity(marker),
  }
}
