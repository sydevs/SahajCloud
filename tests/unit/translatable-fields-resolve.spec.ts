import { describe, expect, it } from 'vitest'

import {
  pickTranslation,
  upsertTranslation,
  withholdsRows,
  writeLanguage,
} from '@/plugins/translatableFields/resolve'

const isEmpty = (value: unknown) => typeof value !== 'string' || value.trim() === ''

const rows = [
  { id: 'a', language: 'de', value: 'Abendmeditation' },
  { id: 'b', language: 'en', value: '' },
  { id: 'c', language: 'fr', value: 'Méditation du soir' },
]

describe('pickTranslation', () => {
  const pick = (language: string, offered = ['de', 'en'], onlyWhenOffered = false) =>
    pickTranslation({ rows, offered, language, isEmpty, onlyWhenOffered })

  it('answers an offered language with its own row', () => {
    expect(pick('de')).toEqual({ value: 'Abendmeditation', language: 'de' })
  })

  it('answers an offered language without text with the first listed language that has some', () => {
    expect(pick('en')).toEqual({ value: 'Abendmeditation', language: 'de' })
  })

  it('answers a language not offered with the original', () => {
    expect(pick('it')).toEqual({ value: 'Abendmeditation', language: 'de' })
  })

  it('leaves a language not offered to the fallback when asked to', () => {
    expect(pick('it', ['de', 'en'], true)).toBeNull()
    expect(pick('en', ['de', 'en'], true)).toEqual({ value: 'Abendmeditation', language: 'de' })
  })

  it('ignores, and keeps, a row in a language no longer listed', () => {
    expect(pick('fr')).toEqual({ value: 'Abendmeditation', language: 'de' })
    expect(pick('fr', ['fr', 'de'])).toEqual({ value: 'Méditation du soir', language: 'fr' })
  })

  it('treats a document listing no language as offered in every one', () => {
    expect(pick('fr', [], true)).toEqual({ value: 'Méditation du soir', language: 'fr' })
    expect(pick('it', [], true)).toEqual({ value: 'Abendmeditation', language: 'de' })
  })

  it('answers nothing when no listed language has text', () => {
    expect(pickTranslation({ rows: [], offered: ['de'], language: 'de', isEmpty })).toBeNull()
  })
})

describe('writeLanguage', () => {
  it('lands a plain write in the request’s language where the document is offered in it', () => {
    expect(writeLanguage(['de', 'en'], 'en')).toBe('en')
  })

  it('lands it in the first language otherwise', () => {
    expect(writeLanguage(['de', 'en'], 'fr')).toBe('de')
    expect(writeLanguage([], 'fr')).toBe('fr')
  })
})

describe('upsertTranslation', () => {
  it('replaces a language’s value and keeps its row id', () => {
    expect(upsertTranslation(rows, 'en', 'Evening')).toContainEqual({
      id: 'b',
      language: 'en',
      value: 'Evening',
    })
  })

  it('adds a language after the rest', () => {
    const next = upsertTranslation(rows, 'it', 'Meditazione')
    expect(next.at(-1)).toEqual({ language: 'it', value: 'Meditazione' })
    expect(next).toHaveLength(4)
  })
})

describe('withholdsRows', () => {
  it('takes the rows out of every signed-in read but a manager’s, and a job’s', () => {
    expect(withholdsRows({ user: null })).toBe(false)
    expect(withholdsRows({ user: { collection: 'managers' } as never })).toBe(false)
    expect(withholdsRows({ user: { collection: 'clients' } as never })).toBe(true)
    expect(withholdsRows({ user: { collection: 'users' } as never })).toBe(true)
  })
})
