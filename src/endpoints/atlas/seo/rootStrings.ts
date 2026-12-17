/**
 * The atlas landing page's own copy — the one page that names no document, so it has
 * no name of its own to borrow (#739). Its title and description live on the `seo`
 * group of `sy-atlas-translations`, already machine-translated into every locale.
 *
 * **The two fallbacks are asymmetric.** `<title>` is mandatory, so a locale with no
 * `seo.root_title` is named by its own `common.chrome.widget_label` before English or
 * a constant is reached; `description` has no fallback at all, because an invented
 * English line in a Dutch `<head>` is worse than none (#646). That is why this read
 * skips the English layer every other reader gets (`readTranslations`'s `english: false`).
 */

import type { PayloadRequest, SelectType } from 'payload'

import type { LocaleCode } from '@/lib/locales'
import { DEFAULT_LOCALE } from '@/lib/locales'
import { readTranslations } from '@/lib/translations/read'

/**
 * The `<title>` used when neither the locale nor English names the atlas at
 * all — no `seo.root_title`, and no `common.chrome.widget_label` either.
 *
 * It is that same key's English wording, title-cased, so the constant is a last
 * resort rather than a second voice: reaching it means the global is empty,
 * which is only true of a brand-new database.
 */
export const ROOT_TITLE_FALLBACK = 'Free Meditation Classes'

/** The landing page's copy for one locale. */
export interface RootSeoStrings {
  /** Always a string — see the fallback chain above. */
  title: string
  /** The locale's own description, or `null`. Never English's. */
  description: string | null
}

/** One locale's raw copy — the two groups the chain reads, each blank or absent. */
export interface RootCopy {
  /** The widget's own chrome strings (`{ chrome: {…} }`). */
  common: Record<string, unknown> | null
  /** The landing page's copy. */
  seo: Record<string, unknown> | null
}

/** A trimmed non-empty string, or `null` — blank and absent mean the same here. */
function text(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * The best name one locale can offer: the landing page's own title, then what
 * the widget already calls itself in that language.
 *
 * Both come from the same locale, so neither borrows another language's words.
 */
function titleIn(copy: RootCopy | null): string | null {
  return text(copy?.seo?.root_title) ?? text(group(copy?.common?.chrome)?.widget_label)
}

/**
 * The fallback chain, as a pure function of what the two reads returned.
 *
 * Exported so the asymmetry above is unit-testable without a database — it is
 * the whole decision this module exists to make, and the `null` English copy
 * (a read that failed, rather than a locale that is blank) is the case a test
 * would otherwise never reach.
 */
export function resolveRootStrings(
  copy: RootCopy | null,
  english: RootCopy | null,
): RootSeoStrings {
  return {
    title: titleIn(copy) ?? titleIn(english) ?? ROOT_TITLE_FALLBACK,
    description: text(copy?.seo?.root_description),
  }
}

/** A group as read back, or `null` when the locale carries none. */
function group(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
}

/** The two groups the landing page's copy is read from. */
const ROOT_COPY_SELECT: SelectType = { common: { chrome: true }, seo: true }

/**
 * The `common` and `seo` groups for one locale, or `null` when the read failed.
 *
 * Never throws: a default title beats a 500 on somebody else's page render. `null`
 * stays distinct from a blank locale, so the caller does not retry the broken read
 * in English.
 */
async function readRootCopy(req: PayloadRequest, locale: LocaleCode): Promise<RootCopy | null> {
  try {
    const { common, seo } = await readTranslations(
      { payload: req.payload, req },
      'sy-atlas-translations',
      locale,
      { english: locale === DEFAULT_LOCALE, select: ROOT_COPY_SELECT },
    )
    return { common: group(common), seo: group(seo) }
  } catch (error) {
    req.payload.logger.debug({
      msg: 'atlasSeo: root copy read failed; using defaults',
      locale,
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

/**
 * The landing page's title and description for `locale`.
 *
 * English is read only when the requested locale names the atlas in neither of
 * its two groups, which a locale with a machine translation always does.
 */
export async function getRootSeoStrings(
  req: PayloadRequest,
  locale: LocaleCode,
): Promise<RootSeoStrings> {
  const copy = await readRootCopy(req, locale)
  if (locale === DEFAULT_LOCALE || copy === null || titleIn(copy)) {
    return resolveRootStrings(copy, copy)
  }
  return resolveRootStrings(copy, await readRootCopy(req, DEFAULT_LOCALE))
}
