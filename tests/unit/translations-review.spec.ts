/** Review state and the text a reader sees, the inputs to a review mark. */
import { describe, expect, it } from 'vitest'

import { canonicalText, textHash } from '@/lib/translations/catalog'
import { readerText, reviewMark, reviewState } from '@/lib/translations/review'
import { markdownToLexical } from '@/lib/translations/richText'

import { leafAt } from '../utils/translationLeaves'

describe('reviewState', () => {
  const mark = reviewMark('Title', 'Titel')

  it('is machine for a key with no mark', () => {
    expect(reviewState(undefined, 'Title', 'Titel')).toBe('machine')
  })

  it('is reviewed while both the English and the text are what the mark saw', () => {
    expect(reviewState(mark, 'Title', 'Titel')).toBe('reviewed')
  })

  it('is stale once the English moved', () => {
    expect(reviewState(mark, 'Heading', 'Titel')).toBe('stale')
  })

  it('is stale once the text moved', () => {
    expect(reviewState(mark, 'Title', 'Überschrift')).toBe('stale')
  })

  it('is stale for a mark whose English or text no longer exists', () => {
    expect(reviewState(mark, undefined, 'Titel')).toBe('stale')
    expect(reviewState(mark, 'Title', undefined)).toBe('stale')
  })
})

describe('reviewMark', () => {
  it('fingerprints both sides', () => {
    expect(reviewMark('a', 'b')).toEqual({ english: textHash('a'), text: textHash('b') })
  })
})

describe('readerText', () => {
  const back = leafAt('common.chrome.back')
  const items = leafAt('common.chrome.items')
  const intro = leafAt('common.chrome.intro')

  it('is the locale’s own value where it is filled, else what code supplies', () => {
    expect(readerText(back, 'Zurück', 'Machine')).toBe('Zurück')
    expect(readerText(back, '  ', 'Machine')).toBe('Machine')
    expect(readerText(back, undefined, undefined)).toBeUndefined()
  })

  it('merges a plural family form by form', () => {
    expect(readerText(items, { one: 'Eins' }, { one: 'm-one', other: 'm-other' })).toBe(
      canonicalText(items, { one: 'Eins', other: 'm-other' }),
    )
    expect(readerText(items, undefined, { other: 'm-other' })).toBe(
      canonicalText(items, { other: 'm-other' }),
    )
  })

  it('reads a richText value as Markdown, and falls to the code Markdown when empty', () => {
    expect(readerText(intro, markdownToLexical('Mein **Text**'), 'Hallo')).toBe('Mein **Text**')
    expect(readerText(intro, markdownToLexical(''), 'Hallo')).toBe('Hallo')
    expect(readerText(intro, null, 'Hallo')).toBe('Hallo')
  })
})
