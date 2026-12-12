import { describe, expect, it } from 'vitest'

import { translatedCopy } from '@/lib/eventQuality/translatedCopy'

describe('translatedCopy', () => {
  it('judges the copy in the class’s first language', () => {
    const event = translatedCopy({
      languages: ['de', 'en'],
      titleTranslations: [
        { language: 'en', value: 'Evening Calm' },
        { language: 'de', value: 'Abendruhe' },
      ],
      address: { street: 'Hauptstr 1', venueNameTranslations: [{ language: 'de', value: 'Haus' }] },
    } as never)

    expect(event.title).toBe('Abendruhe')
    expect((event.address as { venueName?: unknown }).venueName).toBe('Haus')
  })

  it('names the offered languages missing a title or description another language has', () => {
    const event = translatedCopy({
      languages: ['de', 'en', 'fr'],
      titleTranslations: [
        { language: 'de', value: 'Abendruhe' },
        { language: 'en', value: 'Evening Calm' },
      ],
      descriptionTranslations: [],
    } as never)

    expect(event.missingTranslations).toEqual(['fr'])
  })

  it('passes an input with no rows through unchanged', () => {
    const input = { title: 'Typed', languages: ['en'] }
    expect(translatedCopy(input)).toBe(input)
  })
})
