/**
 * CLDR plural categories a translation key expands into when `plural: true`.
 *
 * The union across the app's locales (English needs only one/other; Russian,
 * Ukrainian, and Czech add few/many). Storage cannot hold `zero` or `two`, so
 * no locale may need them (`pluralCategoriesFor` in `./machineFiles`).
 *
 * Its own module because client code reads it too (the admin rows), and the
 * field builder must not pull the server's resolver to get it.
 * `createTranslator` leaves the runtime choice of a category to i18next, which
 * reads it from `Intl.PluralRules`.
 */
export const PLURAL_CATEGORIES = ['one', 'few', 'many', 'other'] as const

export type PluralCategory = (typeof PLURAL_CATEGORIES)[number]

/** The storage keys one declared `plural: true` key expands into. */
export function pluralStorageKeys(key: string): string[] {
  return PLURAL_CATEGORIES.map((category) => `${key}_${category}`)
}
