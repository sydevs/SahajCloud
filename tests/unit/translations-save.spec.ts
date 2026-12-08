/**
 * What a save of a translations global stores (`onlyDeltas`) and the review
 * marks it keeps (`keptReviewMarks`). The one home of both matrices; the hook
 * wiring is proved in `tests/int/translations-resolve.int.spec.ts`.
 */
import { describe, expect, it } from 'vitest'

import { reviewMark } from '@/lib/translations/review'
import { markdownToLexical } from '@/lib/translations/richText'
import { codeValueFor, keptReviewMarks, onlyDeltas } from '@/lib/translations/save'

import { LEAVES, leafAt, machineFile } from '../utils/translationLeaves'

const none = () => undefined

describe('onlyDeltas', () => {
  it('drops a blank and keeps a filled value', () => {
    const out = onlyDeltas(
      LEAVES,
      { common: { chrome: { back: '  ' }, x: 1 }, flat: { title: 'T' } },
      none,
    )
    expect(out).toMatchObject({ common: { chrome: {} }, flat: { title: 'T' } })
  })

  it('drops a value equal to what code supplies, and keeps one that differs', () => {
    const code = (l: { path: string }) => (l.path === 'flat.title' ? 'Titel' : undefined)
    expect(onlyDeltas(LEAVES, { flat: { title: 'Titel' } }, code)).toEqual({ flat: {} })
    expect(onlyDeltas(LEAVES, { flat: { title: 'Anders' } }, code)).toEqual({
      flat: { title: 'Anders' },
    })
  })

  it('drops an undeclared key from the JSON field it sits in', () => {
    const out = onlyDeltas(LEAVES, { common: { chrome: { back: 'Mine', retired: 'old' } } }, none)
    expect(out.common).toEqual({ chrome: { back: 'Mine' } })
  })

  it('compares a plural family form by form', () => {
    const items = leafAt('common.chrome.items')
    const code = (l: { path: string }) =>
      l.path === items.path ? { one: 'A', other: 'B' } : undefined
    const out = onlyDeltas(
      LEAVES,
      { common: { chrome: { items_one: 'A', items_other: 'C', items_many: ' ' } } },
      code,
    )
    expect(out.common).toEqual({ chrome: { items_other: 'C' } })
  })

  it('nulls a richText value that is blank or equal to its code Markdown', () => {
    const intro = leafAt('common.chrome.intro')
    const code = (l: { path: string }) => (l.path === intro.path ? 'Hello **world**' : undefined)

    const same = onlyDeltas(
      LEAVES,
      { common: { chrome_intro: markdownToLexical('Hello **world**') } },
      code,
    )
    expect((same.common as Record<string, unknown>).chrome_intro).toBeNull()

    const blank = onlyDeltas(LEAVES, { common: { chrome_intro: markdownToLexical('') } }, none)
    expect((blank.common as Record<string, unknown>).chrome_intro).toBeNull()

    const edited = markdownToLexical('Hello there')
    const kept = onlyDeltas(LEAVES, { common: { chrome_intro: edited } }, code)
    expect((kept.common as Record<string, unknown>).chrome_intro).toBe(edited)
  })

  it('returns a copy and leaves its input untouched', () => {
    const data = { flat: { title: 'Titel' } }
    onlyDeltas(LEAVES, data, () => 'Titel')
    expect(data).toEqual({ flat: { title: 'Titel' } })
  })
})

describe('codeValueFor', () => {
  const back = leafAt('common.chrome.back')

  it('is the schema default in English, the machine text elsewhere, nothing for a regional English', () => {
    const machine = machineFile({ 'common.chrome.back': 'Zurück' })
    expect(codeValueFor(back, 'en', undefined)).toBe('Back')
    expect(codeValueFor(back, 'de', machine)).toBe('Zurück')
    expect(codeValueFor(back, 'de', undefined)).toBeUndefined()
    expect(codeValueFor(back, 'en-GB', machine)).toBeUndefined()
  })
})

describe('keptReviewMarks', () => {
  it('keeps the marks of declared keys and forgets the rest', () => {
    const kept = reviewMark('Title', 'Titel')
    expect(
      keptReviewMarks(LEAVES, { 'flat.title': kept, 'gone.key': reviewMark('a', 'b') }),
    ).toEqual({ 'flat.title': kept })
  })
})
