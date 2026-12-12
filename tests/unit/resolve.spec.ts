/**
 * `resolveDocument` / `selectIncludes`: what a reader of a translations global
 * sees. This is the one home of the layer matrix; the REST wiring is proved
 * in `tests/int/translations-resolve.int.spec.ts`.
 */
import { describe, expect, it } from 'vitest'

import {
  resolveDocument,
  resolveLeaf,
  selectIncludes,
  type TranslationLayers,
} from '@/lib/translations/resolve'
import { lexicalToMarkdown, markdownToLexical } from '@/lib/translations/richText'

import { LEAVES, leafAt, machineFile } from '../utils/translationLeaves'

const NONE: TranslationLayers = {
  override: null,
  machine: undefined,
  englishOverride: null,
  english: true,
}

describe('resolveLeaf: one string key', () => {
  const back = leafAt('common.chrome.back')

  it('reads the locale override first', () => {
    const layers: TranslationLayers = {
      ...NONE,
      override: { common: { chrome: { back: 'Zurueck!' } } },
      machine: machineFile({ 'common.chrome.back': 'Zurück' }),
      englishOverride: { common: { chrome: { back: 'Go back' } } },
    }
    expect(resolveLeaf(back, layers)).toBe('Zurueck!')
  })

  it('then the machine translation', () => {
    const layers: TranslationLayers = {
      ...NONE,
      machine: machineFile({ 'common.chrome.back': 'Zurück' }),
      englishOverride: { common: { chrome: { back: 'Go back' } } },
    }
    expect(resolveLeaf(back, layers)).toBe('Zurück')
  })

  it('then the stored English override, then the schema default', () => {
    expect(
      resolveLeaf(back, { ...NONE, englishOverride: { common: { chrome: { back: 'Go back' } } } }),
    ).toBe('Go back')
    expect(resolveLeaf(back, NONE)).toBe('Back')
  })

  it('treats a blank override as no override', () => {
    const layers: TranslationLayers = {
      ...NONE,
      override: { common: { chrome: { back: '   ' } } },
      machine: machineFile({ 'common.chrome.back': 'Zurück' }),
    }
    expect(resolveLeaf(back, layers)).toBe('Zurück')
  })

  it('with english:false stops at the machine layer and returns nothing beneath it', () => {
    const layers: TranslationLayers = {
      ...NONE,
      english: false,
      englishOverride: { common: { chrome: { back: 'Go back' } } },
    }
    expect(resolveLeaf(back, layers)).toBeUndefined()
    expect(
      resolveLeaf(back, { ...layers, machine: machineFile({ 'common.chrome.back': 'Zurück' }) }),
    ).toBe('Zurück')
  })
})

describe('resolveLeaf: a plural key, form by form', () => {
  const items = leafAt('common.chrome.items')

  it('keeps the override form it has and takes the others from the machine', () => {
    const layers: TranslationLayers = {
      ...NONE,
      override: { common: { chrome: { items_one: 'Eins' } } },
      machine: machineFile({
        'common.chrome.items': { one: 'm-one', few: 'm-few', many: 'm-many', other: 'm-other' },
      }),
    }
    expect(resolveLeaf(items, layers)).toEqual({
      one: 'Eins',
      few: 'm-few',
      many: 'm-many',
      other: 'm-other',
    })
  })

  it('fills the forms every higher layer lacks from English', () => {
    const layers: TranslationLayers = {
      ...NONE,
      machine: machineFile({ 'common.chrome.items': { one: 'm-one' } }),
    }
    expect(resolveLeaf(items, layers)).toEqual({
      one: 'm-one',
      other: '%{count} items',
    })
  })

  it('with english:false returns only the forms the locale holds, or nothing', () => {
    expect(resolveLeaf(items, { ...NONE, english: false })).toBeUndefined()
    expect(
      resolveLeaf(items, {
        ...NONE,
        english: false,
        override: { common: { chrome: { items_other: 'x' } } },
      }),
    ).toEqual({ other: 'x' })
  })
})

describe('resolveLeaf: a richText key', () => {
  const intro = leafAt('common.chrome.intro')

  it('serves the schema default as the Lexical tree its Markdown stands for', () => {
    const value = resolveLeaf(intro, NONE)
    expect(value).toEqual(markdownToLexical('Hello **world**'))
    expect(lexicalToMarkdown(value)).toBe('Hello **world**')
  })

  it('serves a machine Markdown value as Lexical too', () => {
    const value = resolveLeaf(intro, {
      ...NONE,
      machine: machineFile({ 'common.chrome.intro': 'Hallo *Welt*' }),
    })
    expect(lexicalToMarkdown(value)).toBe('Hallo *Welt*')
  })

  it('serves a stored override tree as it is stored', () => {
    const stored = markdownToLexical('Mine')
    const value = resolveLeaf(intro, {
      ...NONE,
      override: { common: { chrome_intro: stored } },
      machine: machineFile({ 'common.chrome.intro': 'Hallo' }),
    })
    expect(value).toBe(stored)
  })
})

describe('resolveDocument', () => {
  it('builds every declared key in storage shape, and nothing else', () => {
    const doc = resolveDocument(LEAVES, {
      ...NONE,
      override: { common: { chrome: { back: 'Mine', stale: 'left behind' } }, gone: { x: 1 } },
    })

    expect(doc).toEqual({
      common: {
        chrome: {
          back: 'Mine',
          items_one: '%{count} item',
          items_other: '%{count} items',
        },
        chrome_intro: markdownToLexical('Hello **world**'),
      },
      flat: { title: 'Title' },
    })
  })

  it('leaves a richText key null when no layer holds it', () => {
    const doc = resolveDocument(LEAVES, { ...NONE, english: false })
    expect((doc.common as Record<string, unknown>).chrome_intro).toBeNull()
  })

  it('serves only the fields the select keeps', () => {
    const doc = resolveDocument(LEAVES, NONE, (path) => path.join('.') === 'flat')
    expect(doc).toEqual({ flat: { title: 'Title' } })
  })
})

describe('selectIncludes', () => {
  it('includes everything for no select, a non-object or an empty one', () => {
    for (const select of [undefined, null, 'x', {}]) {
      expect(selectIncludes(select, ['common', 'chrome'])).toBe(true)
    }
  })

  it('includes only what an object with a true names', () => {
    const select = { common: { chrome: true }, flat: true }
    expect(selectIncludes(select, ['common', 'chrome'])).toBe(true)
    expect(selectIncludes(select, ['common', 'chrome_intro'])).toBe(false)
    expect(selectIncludes(select, ['flat'])).toBe(true)
    expect(selectIncludes({ common: true }, ['flat'])).toBe(false)
  })

  it('takes a whole group when the select names the group as true', () => {
    expect(selectIncludes({ common: true }, ['common', 'chrome'])).toBe(true)
  })

  it('excludes only what an object of falses names', () => {
    const select = { flat: false }
    expect(selectIncludes(select, ['flat'])).toBe(false)
    expect(selectIncludes(select, ['common', 'chrome'])).toBe(true)
    expect(selectIncludes({ common: { chrome: false } }, ['common', 'chrome'])).toBe(false)
  })
})
