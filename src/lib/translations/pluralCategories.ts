/**
 * CLDR plural categories a translation key expands into when `plural: true`.
 *
 * The union across the app's locales (English needs only one/other; Russian,
 * Ukrainian, and Czech add few/many). Storage cannot hold `zero` or `two`, so
 * no locale may need them (`pluralCategoriesFor`).
 *
 * Its own module because client code reads it too (the admin rows), and the
 * field builder must not pull the server's resolver to get it.
 * `createTranslator` leaves the runtime choice of a category to i18next, which
 * reads it from `Intl.PluralRules`.
 */
export const PLURAL_CATEGORIES = ['one', 'few', 'many', 'other'] as const

export type PluralCategory = (typeof PLURAL_CATEGORIES)[number]

/** Where one form of a declared `plural: true` key is stored. */
export function pluralStorageKey(key: string, category: string): string {
  return `${key}_${category}`
}

/** The storage keys one declared `plural: true` key expands into. */
export function pluralStorageKeys(key: string): string[] {
  return PLURAL_CATEGORIES.map((category) => pluralStorageKey(key, category))
}

const categoriesByLocale = new Map<string, PluralCategory[]>()

/**
 * The plural forms a locale's grammar uses, among those a global can store, in
 * display order. None of our languages needs `zero` or `two`.
 */
export function pluralCategoriesFor(locale: string): PluralCategory[] {
  let categories = categoriesByLocale.get(locale)
  if (!categories) {
    const used = new Set(new Intl.PluralRules(locale).resolvedOptions().pluralCategories)
    categories = PLURAL_CATEGORIES.filter((category) => used.has(category))
    categoriesByLocale.set(locale, categories)
  }
  return categories
}

/** A plural form in a locale: its own, else `other` standing in. */
export function pluralFormIn(
  forms: Partial<Record<string, string>> | null,
  category: string,
): string | undefined {
  return forms?.[category] ?? forms?.other
}

/**
 * A count a category is for in a locale (Russian `few` → 2), or `null` where no
 * whole number selects it (Russian `other`, Czech `many`: fractions only).
 */
export function pluralExampleForCategory(locale: string, category: string): number | null {
  const rules = new Intl.PluralRules(locale)
  for (let n = 1; n <= 200; n++) {
    if (rules.select(n) === category) return n
  }
  return null
}
