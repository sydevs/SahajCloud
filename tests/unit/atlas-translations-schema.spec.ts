/**
 * The Sahaj Atlas translations schema.
 *
 * Groups whose keys mirror code, not copy: `registration.questions` keys are
 * the question names a registration is stored under, `event.auto_title` keys
 * are the auto-title slots. A key renamed on one side alone renders blank, or
 * silently stops matching. The `emails` keys the email resolver reads are held
 * to the schema in `email-strings.spec.ts`.
 */
import { describe, expect, it } from 'vitest'

import atlasTranslationsSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import { EVENT_TITLE_SLOTS } from '@/lib/eventTitle/compose'
import { EVENT_REGISTRATION_QUESTIONS } from '@/lib/registrations/questions'
import {
  type GroupSchema,
  isObjectNode,
  type LeafPropertySchema,
  type StringPropertySchema,
} from '@/lib/translations/catalog'

import { schemaShape } from '../utils/translationsSchemaShape'

const schema = atlasTranslationsSchema as unknown as GroupSchema

function group(...pathSegments: string[]): GroupSchema {
  let node: LeafPropertySchema | GroupSchema = schema
  for (const segment of pathSegments) {
    if (!isObjectNode(node)) throw new Error(`${pathSegments.join('.')} is not a group`)
    const next: LeafPropertySchema | GroupSchema | undefined = node.properties?.[segment]
    if (!next) throw new Error(`${pathSegments.join('.')} does not exist in the schema`)
    node = next
  }
  if (!isObjectNode(node)) throw new Error(`${pathSegments.join('.')} is not a group`)
  return node
}

/** Every declared key, as its dotted path, with plural keys left unexpanded. */
function declaredKeys(node: GroupSchema = schema, prefix = ''): string[] {
  return Object.entries(node.properties ?? {}).flatMap(([key, child]) =>
    isObjectNode(child) ? declaredKeys(child, `${prefix}${key}.`) : [`${prefix}${key}`],
  )
}

function leaf(dotted: string): LeafPropertySchema {
  const segments = dotted.split('.')
  const key = segments.pop() as string
  const found = group(...segments).properties?.[key]
  if (!found || isObjectNode(found)) throw new Error(`${dotted} is not a leaf key`)
  return found
}

/** A string key's own extensions. A richText key declares none of them. */
function stringProps(dotted: string): Partial<StringPropertySchema> {
  const found = leaf(dotted)
  return found.type === 'string' ? found : {}
}

describe('atlas translations schema', () => {
  // ⚠ **No tab list is pinned here, and that is deliberate.** Every atlas key
  // is SahajAtlasWeb's since #1324, so a literal would red this lane on an
  // ordinary sync commit rather than on anything this server decided. What the
  // cases below hold is the part that is still ours: the groups whose keys
  // mirror code here, and which this server would render blank on a rename.
  it('declares the five groups only this server reads', () => {
    // The declaration is upstream's, so the failure this catches is a sync that
    // drops one: the widget renders none of these, so nothing else in this lane
    // would notice until an email or a `<head>` came out empty.
    expect(Object.keys(schema.properties ?? {})).toEqual(
      expect.arrayContaining(['submit', 'seo', 'emails']),
    )
    expect(Object.keys(group('event').properties ?? {})).toContain('auto_title')
    expect(Object.keys(group('common', 'chrome').properties ?? {})).toContain('widget_label')
  })

  it('names registration.questions exactly after EVENT_REGISTRATION_QUESTIONS, in order', () => {
    expect(Object.keys(group('registration', 'questions').properties ?? {})).toEqual(
      EVENT_REGISTRATION_QUESTIONS.map((q) => q.name),
    )
  })

  it('names event.auto_title exactly after EVENT_TITLE_SLOTS', () => {
    expect(Object.keys(group('event', 'auto_title').properties ?? {}).sort()).toEqual(
      [...EVENT_TITLE_SLOTS].sort(),
    )
  })

  it('gives every strict key a maxLength to be strict about', () => {
    const strictWithoutLimit = declaredKeys().filter(
      (key) => stringProps(key).strict === true && stringProps(key).maxLength === undefined,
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
            'event.feedback.confirmed_title',
            'event.feedback.denied_title',
          ] as const
        ).map((key) => [key, [stringProps(key).maxLength, stringProps(key).strict]]),
      ),
    ).toEqual({
      'event.display.chip_today': [14, true],
      'event.display.class_full': [36, true],
      'event.display.contact_to_join_full': [40, true],
      'event.feedback.confirmed_title': [40, true],
      'event.feedback.denied_title': [40, true],
    })
  })

  it('declares the course session count as a plural key', () => {
    expect(stringProps('event.display.sessions_count').plural).toBe(true)
  })

  // Every other assertion here filters a list, so this one proves the list is not empty. A floor,
  // not the exact size: the size changes with every key added.
  it('declares widget-facing keys across many leaf groups', () => {
    expect(schemaShape(schema).leafGroups).toBeGreaterThanOrEqual(30)
    expect(
      declaredKeys().filter(
        (key) =>
          !key.startsWith('emails.') &&
          !key.startsWith('event.auto_title.') &&
          !key.startsWith('seo.'),
      ).length,
    ).toBeGreaterThanOrEqual(200)
  })

  it('describes every key, naming where it appears', () => {
    const undescribed = declaredKeys().filter((key) => !(leaf(key).description ?? '').trim())
    expect(undescribed).toEqual([])
  })
})
