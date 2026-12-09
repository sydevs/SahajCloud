/**
 * The English registrant-email strings, derived from the atlas schema's own
 * `default`s through the resolver production reads with — so a spec never
 * keeps a second copy of the English.
 */

import widgetSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import { collectTranslationLeaves, type TranslationsSchema } from '@/lib/translations/catalog'
import { emailStringsFrom, type EmailStrings } from '@/lib/translations/emailStrings'
import { resolveDocument } from '@/lib/translations/resolve'

/** What code alone supplies in English: the schema's `default` for every key. */
export const ENGLISH_EMAIL_STRINGS: EmailStrings = emailStringsFrom(
  resolveDocument(collectTranslationLeaves(widgetSchema as TranslationsSchema), {
    override: null,
    machine: undefined,
    englishOverride: null,
    english: true,
  }),
)
