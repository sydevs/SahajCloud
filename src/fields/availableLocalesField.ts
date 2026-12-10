import type { SelectField } from 'payload'

import { select as validateSelect } from 'payload/shared'

import type { LocaleCode } from '@/lib/locales'
import { DEFAULT_LOCALE, getLocaleLabel, getLocaleOptions } from '@/lib/locales'
import { parseAvailableLocales } from '@/lib/translations/availableLocales'
import { hasMachineTranslations } from '@/lib/translations/availableLocales'

/** "French", "French and German", "French, German and Dutch". */
function listLabels(locales: LocaleCode[]): string {
  const labels = locales.map((locale) => getLocaleLabel(locale))
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

export interface AvailableLocalesFieldOptions {
  /** The translations global whose machine coverage gates this set. */
  translationsSlug: string
  /** Admin help text. Each surface writes its own — it names that surface's consumers. */
  description: string
}

/**
 * The set of languages a web project offers.
 *
 * Two invariants, both here rather than in a consumer because a stored value
 * that breaks one is a wrong `hreflang` on every page:
 *
 * 1. **`en` is always available.** Every other locale falls back to it.
 * 2. **A locale can only be offered once code translates it** — a committed
 *    machine file (`src/lib/translations/AGENTS.md`). Otherwise the SEO
 *    cluster promises a crawler a page in a language the CMS renders as
 *    English. Publishing a locale only releases its editors' overrides.
 *
 * Supplying `validate` replaces Payload's built-in one, so this composes the
 * built-in `select` validator rather than reimplementing it.
 */
export function availableLocalesField({
  description,
  translationsSlug,
}: AvailableLocalesFieldOptions): SelectField {
  return {
    name: 'availableLocales',
    label: 'Available languages',
    type: 'select',
    hasMany: true,
    required: true,
    options: getLocaleOptions(),
    admin: { description },
    validate: (value, args) => {
      const builtIn = validateSelect(value, args)
      if (builtIn !== true) return builtIn

      const locales = parseAvailableLocales(value)
      if (!locales.includes(DEFAULT_LOCALE)) {
        return 'English must always be available — every other language falls back to it.'
      }

      const missing = locales.filter((locale) => !hasMachineTranslations(translationsSlug, locale))
      if (missing.length === 0) return true
      return `${listLabels(missing)} ${missing.length === 1 ? 'has' : 'have'} no machine translation yet, so ${missing.length === 1 ? 'it' : 'they'} cannot be offered.`
    },
  }
}
