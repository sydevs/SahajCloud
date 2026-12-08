/**
 * What a save of a translations global stores (`onlyDeltas`) and the review
 * marks it writes (`nextReviewMarks`). The one home of both matrices; the hook
 * wiring is proved in `tests/int/translations-resolve.int.spec.ts`.
 */
import { describe, expect, it } from 'vitest'

import { canonicalText } from '@/lib/translations/catalog'
import { reviewMark } from '@/lib/translations/review'
import { markdownToLexical } from '@/lib/translations/richText'
import { codeValueFor, nextReviewMarks, onlyDeltas } from '@/lib/translations/save'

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

describe('nextReviewMarks', () => {
  const title = leafAt('flat.title')
  const english = (l: { path: string }) => (l.path === title.path ? 'Title' : 'Other English')
  const base = { code: none, english }

  it('marks a typed override reviewed, against the English it was written beside', () => {
    const marks = nextReviewMarks(LEAVES, {
      ...base,
      previous: null,
      next: { flat: { title: 'Titel' } },
      marks: {},
    })
    expect(marks).toEqual({ 'flat.title': reviewMark('Title', 'Titel') })
  })

  it('marks a changed override anew', () => {
    const marks = nextReviewMarks(LEAVES, {
      ...base,
      previous: { flat: { title: 'Titel' } },
      next: { flat: { title: 'Überschrift' } },
      marks: { 'flat.title': reviewMark('Title', 'Titel') },
    })
    expect(marks['flat.title']).toEqual(reviewMark('Title', 'Überschrift'))
  })

  it('drops the mark when the override is cleared and the machine text shows again', () => {
    const marks = nextReviewMarks(LEAVES, {
      ...base,
      previous: { flat: { title: 'Titel' } },
      next: { flat: {} },
      marks: { 'flat.title': reviewMark('Title', 'Titel') },
    })
    expect(marks).toEqual({})
  })

  it('keeps every mark outside the fields a partial write carries', () => {
    const marks = nextReviewMarks(LEAVES, {
      ...base,
      previous: { flat: { title: 'Titel' } },
      next: { _status: 'draft' },
      marks: { 'flat.title': reviewMark('Title', 'Titel') },
    })
    expect(marks).toEqual({ 'flat.title': reviewMark('Title', 'Titel') })
  })

  it('drops the mark of a cleared override when the machine text differs from it', () => {
    const marks = nextReviewMarks(LEAVES, {
      ...base,
      code: (l) => (l.path === title.path ? 'Maschine' : undefined),
      previous: { flat: { title: 'Titel' } },
      next: { flat: {} },
      marks: { 'flat.title': reviewMark('Title', 'Titel') },
    })
    expect(marks).toEqual({})
  })

  it('keeps the mark when an override equal to the machine text is pruned, since the reader sees the same text', () => {
    const kept = reviewMark('Title', 'Titel')
    const marks = nextReviewMarks(LEAVES, {
      ...base,
      code: (l) => (l.path === title.path ? 'Titel' : undefined),
      previous: { flat: { title: 'Titel' } },
      next: { flat: {} },
      marks: { 'flat.title': kept },
    })
    expect(marks).toEqual({ 'flat.title': kept })
  })

  it('keeps the mark the admin wrote on a key whose text did not change', () => {
    const admin = reviewMark('Title', 'Titel')
    const marks = nextReviewMarks(LEAVES, {
      ...base,
      previous: { flat: { title: 'Titel' } },
      next: { flat: { title: 'Titel' } },
      marks: { 'flat.title': admin },
    })
    expect(marks).toEqual({ 'flat.title': admin })
  })

  it('gives an unchanged, unmarked key no mark', () => {
    const marks = nextReviewMarks(LEAVES, {
      ...base,
      previous: { flat: { title: 'Titel' } },
      next: { flat: { title: 'Titel' } },
      marks: {},
    })
    expect(marks).toEqual({})
  })

  it('forgets a mark for a key the schema does not declare', () => {
    const marks = nextReviewMarks(LEAVES, {
      ...base,
      previous: null,
      next: {},
      marks: { 'gone.key': reviewMark('a', 'b') },
    })
    expect(marks).toEqual({})
  })

  it('marks a plural key by the text a reader sees, forms the machine supplies included', () => {
    const items = leafAt('common.chrome.items')
    const machine = { one: 'm-one', other: 'm-other' }
    const marks = nextReviewMarks(LEAVES, {
      previous: null,
      next: { common: { chrome: { items_one: 'Eins' } } },
      marks: {},
      code: (l) => (l.path === items.path ? machine : undefined),
      english: (l) => canonicalText(l, l.english),
    })
    expect(marks[items.path]).toEqual(
      reviewMark(
        canonicalText(items, items.english)!,
        canonicalText(items, { one: 'Eins', other: 'm-other' })!,
      ),
    )
  })
})
