import type { CollectionBeforeChangeHook, TextFieldSingleValidation } from 'payload'

import { ValidationError } from 'payload'
import { text as textFieldValidation } from 'payload/shared'

import { URL_RE } from '@/lib/eventQuality'
import { autoEventTitle } from '@/lib/eventTitle/autoTitle'
import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'
import {
  isEmptyText,
  pickTranslation,
  type TranslationFallbackArgs,
  type TranslationRow,
} from '@/plugins/translatableFields'

/**
 * The title read in a language the class has no title in: the auto-title,
 * composed in the reader's own locale — "Evening Meditation at Broadstairs
 * Friends Meeting House", or for an online class "…at Toronto".
 */
export const eventTitleFallback = ({ data, req }: TranslationFallbackArgs) =>
  autoEventTitle({
    address: data.address,
    region: data.region,
    schedule: data.schedule,
    languages: data.languages as string[] | undefined,
    req,
    locale: typeof req.locale === 'string' && isValidLocale(req.locale) ? req.locale : undefined,
  })

/**
 * `validate` for one language's title. A blank title is simply no row, read as
 * the auto-title, so this only refuses a link, and otherwise composes Payload's
 * own text validation — supplying `validate` replaces it, `maxLength` included.
 */
export const eventTitleValidate: TextFieldSingleValidation = (value, options) => {
  if (typeof value === 'string' && URL_RE.test(value)) {
    return 'Remove the link — a title isn’t clickable. Put it in Website or Online URL instead.'
  }
  return textFieldValidation(value, options)
}

/**
 * Stamp `label`, the stored English name the admin lists, sorts and searches
 * events by: the English title, else the English auto-title, else the title in
 * the class's first language.
 *
 * Also the guarantee that a published class can be named at all. A title is
 * read as the auto-title when it has none, so only a class with no title, no
 * venue, no street and no region would read as nothing — refused here, where
 * the answer is known. A draft may be incomplete, as `required` allows.
 */
export const stampEventLabel: CollectionBeforeChangeHook = async ({ data, originalDoc, req }) => {
  const merged = { ...(originalDoc ?? {}), ...data } as Record<string, unknown>
  const rows = merged.titleTranslations as TranslationRow<string>[] | undefined
  const offered = merged.languages as string[] | undefined

  const english = rows?.find((row) => row.language === 'en' && !isEmptyText(row.value))?.value
  const label =
    english?.trim() ||
    (await autoEventTitle({
      address: merged.address,
      region: merged.region,
      schedule: merged.schedule,
      languages: offered,
      req,
      locale: DEFAULT_LOCALE,
    })) ||
    pickTranslation({
      rows,
      offered,
      language: DEFAULT_LOCALE,
      isEmpty: isEmptyText,
    })?.value?.trim() ||
    null

  if (!label && merged._status === 'published') {
    throw new ValidationError({
      collection: 'events',
      errors: [
        {
          path: 'titleTranslations',
          message: 'Add a title — this event has no venue or region to write one from.',
        },
      ],
    })
  }
  return { ...data, label }
}
