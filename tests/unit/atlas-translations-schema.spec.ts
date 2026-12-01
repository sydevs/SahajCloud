/**
 * The Sahaj Atlas translations schema, and the ten seed files beside it (#706).
 *
 * Three contracts, none of which any type can express:
 *
 * 1. **Three groups mirror code, not copy.** `registration.questions` keys are
 *    the question names a registration is stored under, `event.title` keys are
 *    the auto-title slots, and `emails` keys are what the email resolver reads.
 *    A key renamed on one side alone renders blank, or silently stops matching.
 * 2. **A seed may only write keys the schema declares.** Since #705 each JSON
 *    column validates against its own schema on write, so an undeclared key
 *    fails the seed run rather than the review.
 * 3. **A translation may not invent a placeholder.** `%{x}` is substituted from
 *    a fixed set per key. A placeholder English does not have is never
 *    supplied, so it renders literally in front of a visitor.
 */
import { readFileSync } from 'fs'
import path from 'path'

import { describe, expect, it } from 'vitest'

import {
  atlasSchemaClashes,
  atlasTranslationsSchema,
  composeTranslationsSchema,
} from '@/globals/SahajAtlasTranslations/schema'
import ownSchema from '@/globals/SahajAtlasTranslations/translationsSchema.json' with { type: 'json' }
import widgetSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import { EVENT_TITLE_SLOTS } from '@/lib/eventTitle/compose'
import { EVENT_REGISTRATION_QUESTIONS } from '@/lib/registrations/questions'
import { EMAIL_STRING_DEFAULTS, EMAILS_GROUP_DEFAULTS } from '@/lib/translations/emailStrings'
import { PLURAL_CATEGORIES } from '@/lib/translations/pluralCategories'

import { schemaShape } from '../utils/translationsSchemaShape'

const SEED_LOCALES = ['cs', 'de', 'en', 'es', 'fr', 'hu', 'nl', 'pt-BR', 'ru', 'uk'] as const

type Leaf = {
  renamedFrom?: string
  type: 'string' | 'richText'
  maxLength?: number
  strict?: boolean
  plural?: boolean
  description?: string
  default?: string | Record<string, string>
}
type Node = {
  type: 'object'
  properties?: Record<string, Leaf | Node>
  additionalProperties?: boolean
}

const schema = atlasTranslationsSchema as unknown as Node

const isNode = (n: Leaf | Node): n is Node => n.type === 'object'

function group(...pathSegments: string[]): Node {
  let node: Leaf | Node = schema
  for (const segment of pathSegments) {
    if (!isNode(node)) throw new Error(`${pathSegments.join('.')} is not a group`)
    const next: Leaf | Node | undefined = node.properties?.[segment]
    if (!next) throw new Error(`${pathSegments.join('.')} does not exist in the schema`)
    node = next
  }
  if (!isNode(node)) throw new Error(`${pathSegments.join('.')} is not a group`)
  return node
}

/** Every declared key, as its dotted path, with plural keys left unexpanded. */
function declaredKeys(node: Node = schema, prefix = ''): string[] {
  return Object.entries(node.properties ?? {}).flatMap(([key, child]) =>
    isNode(child) ? declaredKeys(child, `${prefix}${key}.`) : [`${prefix}${key}`],
  )
}

/** Every key a locale may store, with plural keys expanded to their family. */
function storageKeys(node: Node = schema, prefix = ''): Set<string> {
  const out = new Set<string>()
  for (const [key, child] of Object.entries(node.properties ?? {})) {
    if (isNode(child)) {
      for (const nested of storageKeys(child, `${prefix}${key}.`)) out.add(nested)
    } else if (child.plural) {
      for (const category of PLURAL_CATEGORIES) out.add(`${prefix}${key}_${category}`)
    } else {
      out.add(`${prefix}${key}`)
    }
  }
  return out
}

function leaf(dotted: string): Leaf {
  const segments = dotted.split('.')
  const key = segments.pop() as string
  const found = group(...segments).properties?.[key]
  if (!found || isNode(found)) throw new Error(`${dotted} is not a leaf key`)
  return found
}

/**
 * The English the schema declares itself, by **storage** key.
 *
 * Expanded, like `storageKeys()`: a plural key declares one value per CLDR
 * form, and each is the English for its own stored key. Keying this by the
 * declared name instead would leave every plural form looking unseeded, which
 * is the direction that reads as a missing translation rather than as a
 * mismatched set.
 */
function declaredEnglish(): Map<string, string> {
  const out = new Map<string, string>()

  for (const key of declaredKeys()) {
    const prop = leaf(key)
    if (prop.plural === true) {
      const forms = typeof prop.default === 'object' && prop.default !== null ? prop.default : {}
      for (const [form, value] of Object.entries(forms)) {
        if (typeof value === 'string') out.set(`${key}_${form}`, value)
      }
    } else if (typeof prop.default === 'string') {
      out.set(key, prop.default)
    }
  }

  return out
}

/** Every storage key whose English the schema declares itself. */
function defaultedKeys(): Set<string> {
  return new Set(declaredEnglish().keys())
}

type SeedFile = Record<string, unknown>

function readSeed(locale: string): SeedFile {
  const file = path.resolve(process.cwd(), `seeds/sy-atlas-translations/data.${locale}.json`)
  return JSON.parse(readFileSync(file, 'utf8')) as SeedFile
}

/** Flattens a seed file to dotted key → value, dropping the `_meta` header. */
function seedEntries(data: SeedFile, prefix = ''): Array<[string, unknown]> {
  return Object.entries(data).flatMap(([key, value]) => {
    if (prefix === '' && key === '_meta') return []
    return value && typeof value === 'object' && !Array.isArray(value)
      ? seedEntries(value as SeedFile, `${prefix}${key}.`)
      : [[`${prefix}${key}`, value] as [string, unknown]]
  })
}

/** `%{name}` placeholders in a string, as a set. */
function placeholders(value: string): Set<string> {
  return new Set(Array.from(value.matchAll(/%\{(\w+)\}/g), (m) => m[1] as string))
}

/** `sessions_count_one` → `sessions_count`, so a family collapses to one name. */
function collapsePlurals(keys: Iterable<string>): Set<string> {
  const suffix = new RegExp(`_(${PLURAL_CATEGORIES.join('|')})$`)
  return new Set(Array.from(keys, (key) => key.replace(suffix, '')))
}

describe('atlas translations schema', () => {
  // The widget's own tabs come first, in the order SahajAtlasWeb declares
  // them, then the groups this server reads. Neither list is pinned here: the
  // widget's is the site's to change, and a literal would red this lane on a
  // sync commit rather than on a change to the composition. What is ours is
  // that the two fragments appear in that order and that nothing is lost
  // between them.
  it('reads the widget tabs in the site’s order, then our own', () => {
    expect(Object.keys(schema.properties ?? {})).toEqual([
      ...Object.keys(widgetSchema.properties),
      ...Object.keys(ownSchema.properties).filter((tab) => !(tab in widgetSchema.properties)),
    ])
  })

  // `event` is the one tab both fragments declare — the widget's three
  // sub-groups and our `title` — so it is the case that proves composition
  // merges rather than overwrites.
  it('merges the event tab from both fragments', () => {
    const subGroups = Object.keys(group('event').properties ?? {})
    expect(subGroups).toEqual(
      expect.arrayContaining([
        ...Object.keys(widgetSchema.properties.event.properties),
        ...Object.keys(ownSchema.properties.event.properties),
      ]),
    )
    expect(subGroups).toContain('title')
  })

  // Reported, not thrown: the composition runs at module load, where a throw
  // takes the admin, the API, the CLI and `prodMigrations` down together. This
  // lane is the gate instead — the `narrow` lane in CI excludes both synced
  // copies, so a sync PR runs this spec.
  it('reports a leaf two fragments both declare, keeping the first', () => {
    const leaf = (defaultEnglish: string) => ({
      type: 'object' as const,
      properties: {
        seo: {
          type: 'object' as const,
          properties: { title: { type: 'string' as const, default: defaultEnglish } },
        },
      },
    })

    const { clashes, schema: composedSchema } = composeTranslationsSchema([
      { name: 'first', schema: leaf('Ours') as never },
      { name: 'second', schema: leaf('Theirs') as never },
    ])

    expect(clashes).toEqual([{ key: 'seo.title', kept: 'first', dropped: 'second' }])
    const seo = composedSchema.properties?.seo as { properties?: Record<string, Leaf> }
    expect(seo.properties?.title?.default).toBe('Ours')
  })

  // The direction that matters on a sync commit: the two shipped fragments must
  // not both declare anything, or one site's wording silently loses.
  it('composes the shipped fragments with no clash', () => {
    expect(atlasSchemaClashes).toEqual([])
  })

  it('names registration.questions exactly after EVENT_REGISTRATION_QUESTIONS, in order', () => {
    expect(Object.keys(group('registration', 'questions').properties ?? {})).toEqual(
      EVENT_REGISTRATION_QUESTIONS.map((q) => q.name),
    )
  })

  it('names event.title exactly after EVENT_TITLE_SLOTS', () => {
    expect(Object.keys(group('event', 'title').properties ?? {}).sort()).toEqual(
      [...EVENT_TITLE_SLOTS].sort(),
    )
  })

  const emailKeys = Object.keys(EMAIL_STRING_DEFAULTS)
  const isRecurrence = (key: string) => key.startsWith('recurrence_')

  /**
   * ⚠ Against `EMAILS_GROUP_DEFAULTS`, not a filter spelled here: that export is
   * what `seeds/translations/import.ts` fills the group from, and the group
   * declares `additionalProperties: false`. A key in it the schema does not
   * declare makes every seed run 400 on `Emails > Emails`.
   */
  it('names emails exactly after EMAILS_GROUP_DEFAULTS, plural families collapsed', () => {
    expect([...collapsePlurals(Object.keys(group('emails').properties ?? {}))].sort()).toEqual(
      [...collapsePlurals(Object.keys(EMAILS_GROUP_DEFAULTS))].sort(),
    )
  })

  /** ⚠ An email's schedule reads the widget's own keys, so a translator writes each once. */
  it('names every recurrence default after a key in event.recurrence', () => {
    expect(Object.keys(group('event', 'recurrence').properties ?? {}).sort()).toEqual(
      emailKeys
        .filter(isRecurrence)
        .map((key) => key.slice('recurrence_'.length))
        .sort(),
    )
  })

  it('gives every strict key a maxLength to be strict about', () => {
    const strictWithoutLimit = declaredKeys().filter(
      (key) => leaf(key).strict === true && leaf(key).maxLength === undefined,
    )
    expect(strictWithoutLimit).toEqual([])
  })

  it('makes the widget’s own copy budgets blocking', () => {
    // These are `i18n-budgets.test.ts` in sydevs/SahajAtlasWeb: each one sits in
    // a slot that breaks rather than merely looking untidy (#706).
    expect(
      Object.fromEntries(
        (
          [
            'event.display.chip_today',
            'event.display.class_full',
            'event.display.contact_to_join_full',
            'common.feedback.confirmed_title',
            'common.feedback.denied_title',
          ] as const
        ).map((key) => [key, [leaf(key).maxLength, leaf(key).strict]]),
      ),
    ).toEqual({
      'event.display.chip_today': [14, true],
      'event.display.class_full': [36, true],
      'event.display.contact_to_join_full': [40, true],
      'common.feedback.confirmed_title': [40, true],
      'common.feedback.denied_title': [40, true],
    })
  })

  it('declares the course session count as a plural key', () => {
    expect(leaf('event.display.sessions_count').plural).toBe(true)
  })

  // Every other assertion here filters a list, so this one proves the list is not empty. A floor,
  // not the exact size: the size changes with every key added.
  it('declares widget-facing keys across many leaf groups', () => {
    expect(schemaShape(schema).leafGroups).toBeGreaterThanOrEqual(30)
    expect(
      declaredKeys().filter(
        (key) =>
          !key.startsWith('emails.') && !key.startsWith('event.title.') && !key.startsWith('seo.'),
      ).length,
    ).toBeGreaterThanOrEqual(200)
  })

  it('describes every key, naming where it appears', () => {
    const undescribed = declaredKeys().filter((key) => !(leaf(key).description ?? '').trim())
    expect(undescribed).toEqual([])
  })
})

describe('atlas translations seeds', () => {
  const declared = storageKeys()

  /**
   * Every English value, from both of its homes. A check reading English from
   * `data.en.json` alone stops seeing a key the moment its copy moves into the
   * schema — so `back_to_results_near`'s `%{place}` would read as invented in
   * the first locale a translator filled.
   *
   * A plural key is left out of the schema half: `collectLeafLookups` ignores a
   * `default` beside one, since its English is a CLDR family rather than a value.
   */
  /**
   * English for every key, from both of its homes.
   *
   * A plural key declares one value per CLDR form, and each is the English for
   * its own storage key — so the declaration expands here exactly as the field
   * builder expands it. Reading only the corpus file would miss every key whose
   * English moved into the schema, silently, since the lookup merely misses.
   */
  const englishValues = (): Map<string, string> =>
    new Map<string, string>([
      ...declaredEnglish(),
      ...(seedEntries(readSeed('en')) as Array<[string, string]>),
    ])

  it.each(SEED_LOCALES)('data.%s.json writes only keys the schema declares', (locale) => {
    const undeclared = seedEntries(readSeed(locale))
      .map(([key]) => key)
      .filter((key) => !declared.has(key))
    expect(undeclared).toEqual([])
  })

  it.each(SEED_LOCALES)('data.%s.json holds a non-blank string for every key', (locale) => {
    const blank = seedEntries(readSeed(locale)).filter(
      ([, value]) => typeof value !== 'string' || value.trim().length === 0,
    )
    expect(blank).toEqual([])
  })

  // Both groups hold live production data. A seed that carried either would
  // overwrite registrant email chrome, or the CMS auto-titles, on every run.
  it.each(SEED_LOCALES)('data.%s.json carries neither emails nor event.title', (locale) => {
    const owned = seedEntries(readSeed(locale))
      .map(([key]) => key)
      .filter((key) => key.startsWith('emails.') || key.startsWith('event.title.'))
    expect(owned).toEqual([])
  })

  // English is the source the merge serves every other locale from, so a key
  // it misses is a key nothing can render. `seo` is the one group no widget
  // view reads, and it is covered here anyway: the seed owns it, and English is
  // the one locale where a blank landing description is an omission rather than
  // the deliberate `null` the endpoint answers with (#778). `emails` and
  // `event.title` are seeded too, but from the English defaults the importer
  // merges into blank keys, never from this file. `few` and `many` are exempt:
  // English has no such plural category, and a value there would be invented.
  // A key declaring its own `default` is exempt for the reason the case below
  // states.
  it('data.en.json covers every key the schema declares, bar the ones declaring their own', () => {
    const seeded = new Set(seedEntries(readSeed('en')).map(([key]) => key))
    const defaulted = defaultedKeys()
    const missing = [...declared].filter(
      (key) =>
        !seeded.has(key) &&
        !defaulted.has(key) &&
        !key.startsWith('emails.') &&
        !key.startsWith('event.title.') &&
        !/_(few|many)$/.test(key),
    )
    expect(missing).toEqual([])
    // English now has two homes, so the floor that keeps this case from
    // passing over nothing spans both: most of the widget's keys declare their
    // own default and are deliberately absent from the corpus file.
    expect(englishValues().size).toBeGreaterThan(150)
  })

  // One home per key. A `default` in `translationsSchema.json` is what reaches
  // a database that predates the key, and a second copy here would be free to
  // disagree with it — in the file the admin and the seed actually write from.
  // English only: another locale's value for such a key is a real translation.
  it('leaves a key declaring a schema default out of data.en.json', () => {
    const seeded = new Set(seedEntries(readSeed('en')).map(([key]) => key))
    const defaulted = defaultedKeys()

    // The case above exempts exactly this set, so an empty one would make both
    // pass over nothing.
    expect(defaulted.size).toBeGreaterThan(0)
    expect([...defaulted].filter((key) => seeded.has(key))).toEqual([])
  })

  it.each(SEED_LOCALES.filter((l) => l !== 'en'))(
    'data.%s.json invents no placeholder English lacks',
    (locale) => {
      const english = englishValues()

      // A plural category English does not use (`few`, `many`) has no English
      // value of its own, so `other` is what it must agree with.
      const reference = (key: string): string =>
        english.get(key) ?? english.get(key.replace(/_(few|many)$/, '_other')) ?? ''

      const invented: Array<[string, string[]]> = []
      const entries = seedEntries(readSeed(locale)) as Array<[string, string]>

      for (const [key, value] of entries) {
        const allowed = placeholders(reference(key))
        const extra = [...placeholders(value)].filter((name) => !allowed.has(name))
        if (extra.length > 0) invented.push([key, extra])
      }

      expect(invented).toEqual([])
      expect(entries.length).toBeGreaterThan(150)
    },
  )

  // #782: 22 values in `data.hu.json` were the English string — the whole
  // registration form, its three validation errors, and the country list's own
  // heading. Nothing downstream could report it. `_meta.omitted_keys` says an
  // untranslated key is OMITTED, never blank, so the English merge (#705)
  // serves English for it openly; an English VALUE arrives at the merge
  // indistinguishable from a real translation.
  //
  // Every locale is pinned, not `hu` alone. The same defect sits in `nl`
  // today: `registration.form.submit` is the English verb `Register`, on the
  // button a Dutch visitor presses. An entry below is a CLAIM that the value
  // is right in that language — a loanword, or a format string carrying no
  // words at all. Adding one asks for that claim to be true.
  //
  // The comparison folds case and trims, because #782 is its own proof that
  // byte equality is too weak: five `event.recurrence.monthly_*` values were
  // English prose differing from `data.en.json` in one capital letter
  // (`of Every Month` against `of every month`), and rendered in English
  // exactly as the other 22 did. Folding costs nothing — it matched no value
  // byte equality did not already match, across all ten files.
  const ENGLISH_VALUES_ALLOWED: Record<Exclude<(typeof SEED_LOCALES)[number], 'en'>, string[]> = {
    // `%{start} – %{end}` is a format string with no word in it, so every
    // locale shares it. `Online` is the same word in seven of these languages.
    // `%{title} in %{place}` is a plain pattern that German and Dutch both write
    // the same way.
    cs: ['filters.dates.pill_range'],
    de: ['filters.dates.pill_range'],
    es: ['filters.dates.pill_range'],
    fr: ['filters.dates.label', 'filters.dates.pill_range'],
    hu: ['filters.dates.pill_range'],
    nl: [
      'calendar.view_week',
      'event.actions.contact',
      'event.actions.website',
      'filters.chrome.title',
      'filters.dates.pill_range',
      // ⚠ NOT a loanword. Dutch for this button is `Aanmelden`, and this is
      // #782's own defect in another file. Pinned so it is named, not hidden.
      'registration.form.submit',
    ],
    'pt-BR': ['filters.dates.pill_range'],
    ru: ['filters.dates.pill_range'],
    uk: ['filters.dates.pill_range'],
  }

  it.each(SEED_LOCALES.filter((locale) => locale !== 'en'))(
    'data.%s.json holds no English value outside its allowlist',
    (locale) => {
      const english = englishValues()
      const fold = (value: string): string => value.trim().toLowerCase()

      const untranslated = (seedEntries(readSeed(locale)) as Array<[string, string]>)
        .filter(([key, value]) => {
          const source = english.get(key)
          return (
            typeof source === 'string' && typeof value === 'string' && fold(source) === fold(value)
          )
        })
        .map(([key]) => key)
        .sort()

      expect(untranslated).toEqual(
        ENGLISH_VALUES_ALLOWED[locale as keyof typeof ENGLISH_VALUES_ALLOWED],
      )
    },
  )
})
