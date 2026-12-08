/**
 * Unit tests for the admin plural helpers — which CLDR categories a locale's
 * translation row shows, and the example count each label hints at.
 */
import { describe, expect, it } from 'vitest'

import { pluralExampleForCategory } from '@/components/admin/TranslationsRow/plural'
import { pluralCategoriesFor } from '@/lib/translations/pluralCategories'

describe('pluralCategoriesFor', () => {
  it('returns only the categories a locale uses, in display order', () => {
    expect(pluralCategoriesFor('en')).toEqual(['one', 'other'])
    expect(pluralCategoriesFor('ru')).toEqual(['one', 'few', 'many', 'other'])
    expect(pluralCategoriesFor('uk')).toEqual(['one', 'few', 'many', 'other'])
    expect(pluralCategoriesFor('cs')).toEqual(['one', 'few', 'many', 'other'])
    expect(pluralCategoriesFor('fr')).toEqual(['one', 'many', 'other'])
  })
})

describe('pluralExampleForCategory', () => {
  it('returns a representative whole number for a category', () => {
    expect(pluralExampleForCategory('en', 'one')).toBe(1)
    expect(pluralExampleForCategory('en', 'other')).toBe(2)
    expect(pluralExampleForCategory('ru', 'few')).toBe(2)
    expect(pluralExampleForCategory('ru', 'many')).toBe(5)
    expect(pluralExampleForCategory('cs', 'other')).toBe(5)
  })

  it('returns null for a category no whole number selects (fraction-only)', () => {
    // Russian `other` and Czech `many` only apply to fractional counts.
    expect(pluralExampleForCategory('ru', 'other')).toBeNull()
    expect(pluralExampleForCategory('cs', 'many')).toBeNull()
  })
})
