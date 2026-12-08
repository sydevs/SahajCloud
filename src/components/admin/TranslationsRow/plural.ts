/**
 * Locale-aware plural helpers for the admin translation row.
 *
 * A `plural: true` key is stored as its CLDR family (`<key>_one`/`_few`/…). When
 * editing a locale, the row only needs the categories *that locale* actually
 * uses — English has one/other; Russian/Ukrainian/Czech add few/many. That set
 * comes from `Intl.PluralRules` through `pluralCategoriesFor`
 * (`@/lib/translations/pluralCategories`), which the machine check reads too.
 */

/**
 * A representative count for a category in a locale (e.g. Russian `few` → 2),
 * so the input can hint "the count it is for". Returns `null` for a category no
 * whole number selects (e.g. Russian `other`, Czech `many` — fractions only).
 */
export function pluralExampleForCategory(localeCode: string, category: string): number | null {
  const rules = new Intl.PluralRules(localeCode)
  for (let n = 1; n <= 200; n++) {
    if (rules.select(n) === category) return n
  }
  return null
}
