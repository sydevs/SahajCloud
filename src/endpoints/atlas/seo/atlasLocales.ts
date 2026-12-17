/**
 * The languages the atlas is offered in, from the `sy-atlas-config` global.
 *
 * **The global is the source of truth** (#645 follow-up): it replaced a constant duplicating
 * `supportedLanguages` in sydevs/SahajAtlasWeb, so enabling a language is a content decision. Since
 * #705 `availableLocales` is gated on `hasMachineTranslations`, so a locale offered here renders.
 *
 * The widget must ship a UI bundle for every language enabled here and is the only side that knows
 * what it shipped, so SahajAtlasWeb asserts `bundles ⊇ enabled` in CI. A language with no bundle
 * renders English while our `hreflang` promises a crawler a page; no runtime guard here,
 * deliberately, since a silent intersection would hide the misconfiguration.
 */

import type { PayloadRequest } from 'payload'

import type { LocaleCode } from '@/lib/locales'
import { readAvailableLocales } from '@/lib/translations/availableLocales'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

/** `req.context` key for the per-request locale memo. */
const LOCALES_MEMO_KEY = 'atlas:enabledLocales'

async function loadEnabledLocales(req: PayloadRequest): Promise<LocaleCode[]> {
  const config = await req.payload.findGlobal({
    slug: 'sy-atlas-config',
    depth: 0,
    overrideAccess: true,
    req,
  })
  return readAvailableLocales((config as { availableLocales?: unknown }).availableLocales)
}

/**
 * The enabled locales for this request, resolved once.
 *
 * Memoized on the request like the region tree, so a route that resolves a
 * document, its ancestry and its listing still reads the global exactly once.
 *
 * An unconfigured row answers `['en']` — see `readAvailableLocales` for why
 * that, and not the launch set, is the safe default.
 */
export function getAtlasLocales(req: PayloadRequest): Promise<LocaleCode[]> {
  return memoizeOnRequest(req, LOCALES_MEMO_KEY, () => loadEnabledLocales(req))
}
