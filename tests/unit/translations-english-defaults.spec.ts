/**
 * The English a translations schema declares, and what a seed does with it.
 *
 * These two functions are what replaced a hand-written data migration per key
 * (#1218), so the rules they encode — English only, one column per leaf group,
 * a plural family only where the declaration names its forms — are the whole
 * contract between a `default` in a translations schema and the value a reader
 * ends up with.
 *
 * The SQL half is not here: `reconcileEnglishDefaults` needs a database, and
 * `tests/int/translations-globals.int.spec.ts` is where it runs.
 *
 * Unit lane: pure JSON in, no Payload bootstrap.
 */

import { describe, expect, it } from 'vitest'

import {
  collectDeclaredKeys,
  columnOf,
  storageOfDotted,
  withEnglishDefaults,
  type DefaultsSchema,
} from '@/lib/translations/englishDefaults'

import wmWebSchema from '../../src/globals/WeMeditateWebTranslations/translationsSchema.json' with { type: 'json' }

const nested: DefaultsSchema = {
  properties: {
    blocks: {
      type: 'object',
      properties: {
        general: {
          type: 'object',
          properties: {
            sidetext: { type: 'string', default: 'Ancient Wisdom' },
            hours: { type: 'string' },
          },
        },
        a11y: {
          type: 'object',
          properties: { label: { type: 'string', default: 'Decorative' } },
        },
      },
    },
  },
}

const flat: DefaultsSchema = {
  properties: {
    navigation: {
      type: 'object',
      properties: {
        about: { type: 'string', default: 'About' },
        count: { type: 'string', plural: true, default: 'ignored' },
        intro: { type: 'richText', default: 'ignored' },
      },
    },
  },
}

/**
 * `collectDeclaredKeys`' declared English, in the shape the column-oriented
 * cases below read.
 *
 * The walk itself returns every declared key, defaulted or not, because the
 * reconciliation needs the whole set to know what to sweep. These cases are
 * about the English half, so they project it — deliberately here and not in the
 * source, where a second walk was what this replaced.
 */
function declaredDefaults(
  schema: DefaultsSchema,
): Array<{ column: string; values: Record<string, string> }> {
  const out: Array<{ column: string; values: Record<string, string> }> = []
  for (const [column, keys] of collectDeclaredKeys(schema)) {
    const values: Record<string, string> = {}
    for (const [key, declaration] of keys) {
      if (declaration.englishDefault !== undefined) values[key] = declaration.englishDefault
    }
    if (Object.keys(values).length > 0) out.push({ column, values })
  }
  return out
}

describe('collectDeclaredKeys', () => {
  it('names one column per leaf group, under its parent tab', () => {
    expect(declaredDefaults(nested)).toEqual([
      { column: 'blocks_general', values: { sidetext: 'Ancient Wisdom' } },
      { column: 'blocks_a11y', values: { label: 'Decorative' } },
    ])
  })

  it('names a flat tab by the tab itself', () => {
    expect(declaredDefaults(flat)).toEqual([{ column: 'navigation', values: { about: 'About' } }])
  })

  // A plural key stores a CLDR family, so a single string names no storage key
  // of it. A richText key is its own column, not a member of the group's blob.
  it('takes no default from a string on a plural key, or from a richText key', () => {
    const [{ values }] = declaredDefaults(flat)
    expect(Object.keys(values)).toEqual(['about'])
  })

  // The producer schemas declare a plural key's English per CLDR form, which
  // is the only shape that names storage keys. English needs one and other;
  // `pluralize()` resolves few and many to other at render, so a declaration
  // that omits them fills nothing rather than guessing.
  it('expands a plural key whose default names its forms', () => {
    const plural: DefaultsSchema = {
      properties: {
        calendar: {
          type: 'object',
          properties: {
            day_count: {
              type: 'string',
              plural: true,
              default: { one: '%{count} class', other: '%{count} classes' },
            },
          },
        },
      },
    }

    expect(declaredDefaults(plural)).toEqual([
      {
        column: 'calendar',
        values: { day_count_one: '%{count} class', day_count_other: '%{count} classes' },
      },
    ])
  })

  it('finds nothing in a schema that declares nothing', () => {
    expect(declaredDefaults({ properties: { footer: { type: 'object' } } })).toEqual([])
  })

  // The shipped schema is a synced copy of WeMeditateWeb's own declaration, so
  // no case here may name one of its keys — the site adds and renames them,
  // and a literal would red this lane on the sync commit rather than on a
  // change to this mechanism. What is ours is the mapping: every value the walk
  // reports is the one the schema declares, at the column its nesting names.
  // `wm-web-translations-seed.spec.ts` holds the other half, that the corpus
  // file does not carry the key too.
  it('reads every declared default off the shipped WeMeditate Web schema', () => {
    const schema = wmWebSchema as unknown as DefaultsSchema
    const columns = declaredDefaults(schema)
    expect(columns.length).toBeGreaterThan(0)

    // The schema's own declarations, as `<leaf key>=<default>` pairs. Walking
    // forward avoids reversing a column name, which is ambiguous: a flat tab's
    // column is the tab itself, and a tab slug may hold an underscore.
    const declared: string[] = []
    const walk = (node: { properties?: Record<string, unknown> }): void => {
      for (const [key, child] of Object.entries(node.properties ?? {})) {
        const leaf = child as { type?: string; default?: unknown; plural?: boolean }
        if (leaf.type === 'object') {
          walk(leaf as { properties?: Record<string, unknown> })
        } else if (leaf.plural === true) {
          // A plural key's declaration names one value per CLDR form, and each
          // becomes its own storage key.
          const forms =
            typeof leaf.default === 'object' && leaf.default !== null ? leaf.default : {}
          for (const [form, value] of Object.entries(forms as Record<string, unknown>)) {
            if (typeof value === 'string') declared.push(`${key}_${form}=${value}`)
          }
        } else if (typeof leaf.default === 'string') {
          declared.push(`${key}=${leaf.default}`)
        }
      }
    }
    walk(schema)

    const reported = columns.flatMap(({ values }) =>
      Object.entries(values).map(([key, value]) => `${key}=${value}`),
    )
    expect(reported.sort()).toEqual(declared.sort())
  })
})

// A `renamedFrom` names a key the schema no longer declares, so there is
// nothing left to read its nesting off and the column is derived from the
// segment count instead. These cases pin that against `columnOf`, the one home
// of the join, in both branches — and pin the refusal, because a path naming no
// storage carries no translation across and that reads exactly like a key
// nobody translated.
describe('storageOfDotted', () => {
  it('reads a three-segment path as a sub-group, as columnOf spells it', () => {
    expect(storageOfDotted('common.form_errors.email')).toEqual({
      column: columnOf({ groupField: 'common', fieldName: 'form_errors' }),
      key: 'email',
    })
  })

  it('reads a two-segment path as a flat tab, as columnOf spells it', () => {
    expect(storageOfDotted('calendar.view_week')).toEqual({
      column: columnOf({ groupField: null, fieldName: 'calendar' }),
      key: 'view_week',
    })
  })

  it.each(['calendar', 'a.b.c.d', ''])('names no storage for %o', (path) => {
    expect(storageOfDotted(path)).toBeNull()
  })
})

describe('withEnglishDefaults', () => {
  it('adds a declared key the data omits', () => {
    const merged = withEnglishDefaults({ blocks: { general: { hours: 'Hours' } } }, nested)
    expect(merged.blocks).toEqual({
      general: { hours: 'Hours', sidetext: 'Ancient Wisdom' },
      a11y: { label: 'Decorative' },
    })
  })

  it('keeps a value the data already carries', () => {
    const merged = withEnglishDefaults({ blocks: { general: { sidetext: 'Old Wisdom' } } }, nested)
    expect((merged.blocks as Record<string, Record<string, string>>).general.sidetext).toBe(
      'Old Wisdom',
    )
  })

  // A seed run is the deliberate act the boot-time reconciliation is not, so
  // it is the one writer allowed to refill an emptied key.
  it('fills a blank value', () => {
    const merged = withEnglishDefaults({ blocks: { general: { sidetext: '   ' } } }, nested)
    expect((merged.blocks as Record<string, Record<string, string>>).general.sidetext).toBe(
      'Ancient Wisdom',
    )
  })

  it('leaves the caller’s document untouched', () => {
    const data = { blocks: { general: { hours: 'Hours' } } }
    withEnglishDefaults(data, nested)
    expect(data).toEqual({ blocks: { general: { hours: 'Hours' } } })
  })

  it('carries every other field through', () => {
    const merged = withEnglishDefaults({ footer: { copyright: '©' } }, flat)
    expect(merged.footer).toEqual({ copyright: '©' })
    expect(merged.navigation).toEqual({ about: 'About' })
  })
})
