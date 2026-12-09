/**
 * What a machine value owes its English (`valueProblems`), and the committed
 * machine files against their schemas (`fileProblems`). The CLI's own `check`
 * runs the same functions, so this lane and `pnpm translations:machine check`
 * cannot disagree.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import atlasSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import appSchema from '@/globals/WeMeditateAppTranslations/translationsSchema.json' with { type: 'json' }
import webSchema from '@/globals/WeMeditateWebTranslations/translationsSchema.json' with { type: 'json' }
import { machineFileFor } from '@/lib/translations/availableLocales'
import { collectTranslationLeaves, type TranslationsSchema } from '@/lib/translations/catalog'
import {
  machineLocales,
  TRANSLATIONS_SLUGS,
  type TranslationsSlug,
} from '@/lib/translations/machineFiles'

import {
  fileProblems,
  registrySource,
  valueProblems,
} from '../../scripts/translations-machine-check'
import { leafWith } from '../utils/translationLeaves'

describe('valueProblems: a string key', () => {
  const plain = leafWith({ type: 'string', default: 'Hello' })

  it('accepts a clean value', () => {
    expect(valueProblems(plain, 'de', 'Hallo')).toEqual([])
  })

  it('has nothing to check for a key with no English', () => {
    expect(valueProblems(leafWith({ type: 'string' }), 'de', undefined)).toEqual([])
  })

  it('reports a missing, blank or wrongly shaped value', () => {
    expect(valueProblems(plain, 'de', undefined)).toEqual(['is missing'])
    expect(valueProblems(plain, 'de', '  ')).toEqual(['is blank'])
    expect(valueProblems(plain, 'de', { one: 'x' })).toEqual(['should be a string'])
  })

  it('refuses surrounding whitespace the English does not have', () => {
    expect(valueProblems(plain, 'de', ' Hallo')).toEqual(['has leading or trailing whitespace'])
  })

  it.each([
    ['%{name}', 'Hi %{name}', 'Hallo %{name}', 'Hallo'],
    ['{months}', 'Every {months} months', 'Alle {months} Monate', 'Alle {mois} Monate'],
  ])('keeps the %s placeholder, neither dropped nor invented', (_label, english, good, bad) => {
    const leaf = leafWith({ type: 'string', default: english })
    expect(valueProblems(leaf, 'de', good)).toEqual([])
    expect(valueProblems(leaf, 'de', bad)).toEqual([expect.stringContaining('placeholders')])
    expect(valueProblems(leaf, 'de', `${good} %{extra}`)).toEqual([
      expect.stringContaining('placeholders'),
    ])
  })

  it('keeps the English’s line breaks', () => {
    const leaf = leafWith({ type: 'string', default: 'one\ntwo' })
    expect(valueProblems(leaf, 'de', 'eins\nzwei')).toEqual([])
    expect(valueProblems(leaf, 'de', 'eins zwei')).toEqual([expect.stringContaining('line breaks')])
  })

  it('enforces a strict limit and ignores a soft one', () => {
    const strict = leafWith({ type: 'string', default: 'Hi', maxLength: 5, strict: true })
    const soft = leafWith({ type: 'string', default: 'Hi', maxLength: 5 })
    expect(valueProblems(strict, 'de', '12345')).toEqual([])
    expect(valueProblems(strict, 'de', '123456')).toEqual([expect.stringContaining('strict limit')])
    expect(valueProblems(soft, 'de', '123456')).toEqual([])
  })
})

describe('valueProblems: glossary proper names', () => {
  it('keeps a glossary spelling the English uses', () => {
    const leaf = leafWith({ type: 'string', default: 'Balance Ida and Pingala' })
    expect(valueProblems(leaf, 'de', 'Ida und Pingala ausgleichen')).toEqual([])
    expect(valueProblems(leaf, 'de', 'Kanäle ausgleichen')).toEqual([
      'drops the glossary spelling "Ida"',
      'drops the glossary spelling "Pingala"',
    ])
  })

  it('matches a name as a whole word, so "Ida" is not found in "guidance"', () => {
    const leaf = leafWith({ type: 'string', default: 'Some guidance' })
    expect(valueProblems(leaf, 'de', 'Eine Anleitung')).toEqual([])
  })

  it('asks nothing of a language the glossary does not name', () => {
    const leaf = leafWith({ type: 'string', default: 'Balance Ida' })
    expect(valueProblems(leaf, 'ru', 'Баланс')).toEqual([])
  })
})

describe('valueProblems: a richText key', () => {
  const leaf = leafWith({ type: 'richText', default: 'Read [the guide](https://a.test/g).' })

  it('keeps the links of the English', () => {
    expect(valueProblems(leaf, 'de', 'Lies [die Anleitung](https://a.test/g).')).toEqual([])
    expect(valueProblems(leaf, 'de', 'Lies die Anleitung.')).toEqual([
      expect.stringContaining('links'),
    ])
    expect(valueProblems(leaf, 'de', 'Lies [die Anleitung](https://b.test/g).')).toEqual([
      expect.stringContaining('links'),
    ])
  })
})

describe('valueProblems: a plural key', () => {
  const leaf = leafWith({
    type: 'string',
    plural: true,
    default: { one: '%{count} class', other: '%{count} classes' },
  })

  it('wants every form the locale’s grammar uses', () => {
    expect(valueProblems(leaf, 'de', { one: 'eine Klasse', other: '%{count} Klassen' })).toEqual([])
    const ru = valueProblems(leaf, 'ru', { one: '1', other: '%{count}' })
    expect(ru).toEqual([
      expect.stringContaining('form "few" is blank'),
      expect.stringContaining('form "many" is blank'),
    ])
  })

  it('lets a form spell its number in words, but not invent another placeholder', () => {
    expect(valueProblems(leaf, 'de', { one: 'eine Klasse', other: 'Klassen' })).toEqual([])
    expect(valueProblems(leaf, 'de', { one: 'eine Klasse', other: '%{count} %{x}' })).toEqual([
      expect.stringContaining('form "other" placeholders'),
    ])
  })

  it('refuses a form storage does not hold, and a non-object value', () => {
    expect(
      valueProblems(leaf, 'de', { one: 'a', other: '%{count} b', zero: 'z' } as never),
    ).toEqual(['form "zero" is not one storage holds'])
    expect(valueProblems(leaf, 'de', 'text')).toEqual(['should be an object of plural forms'])
  })
})

describe('the committed machine files', () => {
  const SCHEMAS: Record<TranslationsSlug, TranslationsSchema> = {
    'sy-atlas-translations': atlasSchema as unknown as TranslationsSchema,
    'wm-web-translations': webSchema as unknown as TranslationsSchema,
    'wm-app-translations': appSchema as unknown as TranslationsSchema,
  }
  const MACHINE_DIR = path.join(process.cwd(), 'src/lib/translations/machine')

  // A locale still being translated has no file, and is not a failure here;
  // `pnpm translations:machine check` is what names it. A file that exists
  // must be whole.
  it('serves its schema in every global and locale that has a file', () => {
    const problems: string[] = []
    let checked = 0
    for (const slug of TRANSLATIONS_SLUGS) {
      const leaves = collectTranslationLeaves(SCHEMAS[slug])
      for (const locale of machineLocales()) {
        const file = machineFileFor(slug, locale)
        if (!file) continue
        checked++
        for (const { path: key, problem } of fileProblems(leaves, locale, file)) {
          problems.push(`${slug}/${locale} ${key} ${problem}`)
        }
      }
    }
    expect(checked).toBeGreaterThan(0)
    expect(problems).toEqual([])
  })

  // Direction: files on disk ⊆ registry, so a file nobody registered (and so
  // never served) fails; registry ⊆ files, so an entry for a deleted one fails.
  it('registers exactly the files on disk', () => {
    const files = TRANSLATIONS_SLUGS.flatMap((slug) =>
      readdirSync(path.join(MACHINE_DIR, slug))
        .sort()
        .filter((name) => name.endsWith('.json'))
        .map((name) => ({ slug, locale: name.slice(0, -'.json'.length) })),
    )
    expect(readFileSync(path.join(MACHINE_DIR, 'index.ts'), 'utf8')).toBe(registrySource(files))
  })
})
