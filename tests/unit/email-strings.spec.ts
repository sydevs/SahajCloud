/**
 * Unit tests for the registrant-email translation resolver.
 *
 * `resolveEmailStrings` reads through the one translations resolver, so each
 * key comes from the locale's override, then its machine translation, then
 * English (the atlas schema's `default`). The layers' own matrix lives in
 * `resolve.spec.ts`; this proves the wiring and the never-throws guarantee.
 */
import type { Payload } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import widgetSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import { stripMarks } from '@/lib/livePreview/translationPreview'
import { machineFileFor } from '@/lib/translations/availableLocales'
import { collectTranslationLeaves, type TranslationsSchema } from '@/lib/translations/catalog'
import {
  EMAIL_STRING_KEYS,
  emailPreviewStrings,
  resolveEmailStrings,
} from '@/lib/translations/emailStrings'

import { ENGLISH_EMAIL_STRINGS } from '../utils/emailStrings'

const SLUG = 'sy-atlas-translations'

/**
 * A stub Payload whose `findGlobal` returns the given `emails` blob as a
 * published document, with the config the resolver finds the schema on.
 */
function stubPayload(emails: unknown, opts: { reject?: boolean } = {}) {
  const findGlobal = opts.reject
    ? vi.fn().mockRejectedValue(new Error('db down'))
    : vi.fn().mockResolvedValue({ emails, _status: 'published' })
  return {
    findGlobal,
    config: { globals: [{ slug: SLUG, custom: { translationsSchema: widgetSchema } }] },
    logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
  } as unknown as Payload & { findGlobal: ReturnType<typeof vi.fn> }
}

/** The machine file's own text for an `emails` key, which no override has touched. */
function machineEmail(locale: string, key: string): string {
  const text = machineFileFor(SLUG, locale)?.strings[`emails.${key}`]
  if (typeof text !== 'string') throw new Error(`no machine text for emails.${key} in ${locale}`)
  return text
}

describe('resolveEmailStrings', () => {
  it('returns the override for a stored key', async () => {
    const payload = stubPayload({ confirmation_heading: 'Du bist angemeldet' })

    const strings = await resolveEmailStrings({ payload, locale: 'de' })

    expect(strings.confirmation_heading).toBe('Du bist angemeldet')
    expect(payload.findGlobal).toHaveBeenCalledWith(
      expect.objectContaining({ slug: SLUG, locale: 'de' }),
    )
  })

  it('falls back to the machine translation per key, not to English', async () => {
    const strings = await resolveEmailStrings({
      payload: stubPayload({ confirmation_heading: 'Du bist angemeldet' }),
      locale: 'de',
    })

    expect(strings.when_label).toBe(machineEmail('de', 'when_label'))
    expect(strings.footer_reason).toBe(machineEmail('de', 'footer_reason'))
  })

  it('ignores blank and non-string values', async () => {
    const strings = await resolveEmailStrings({
      payload: stubPayload({ when_label: '   ', where_label: 42, about_label: null }),
    })

    expect(strings.when_label).toBe(ENGLISH_EMAIL_STRINGS.when_label)
    expect(strings.where_label).toBe(ENGLISH_EMAIL_STRINGS.where_label)
    expect(strings.about_label).toBe(ENGLISH_EMAIL_STRINGS.about_label)
  })

  it('returns the full English copy when the global has no emails group', async () => {
    const strings = await resolveEmailStrings({ payload: stubPayload(undefined) })
    expect(strings).toEqual(ENGLISH_EMAIL_STRINGS)
  })

  it('defaults to the `en` locale when none is given', async () => {
    const payload = stubPayload({})
    await resolveEmailStrings({ payload })

    expect(payload.findGlobal).toHaveBeenCalledWith(expect.objectContaining({ locale: 'en' }))
  })

  it('never throws — a failed read yields what code supplies rather than blocking the send', async () => {
    const payload = stubPayload(undefined, { reject: true })

    const strings = await resolveEmailStrings({ payload })
    expect(strings).toEqual(ENGLISH_EMAIL_STRINGS)

    const german = await resolveEmailStrings({ payload, locale: 'de' })
    expect(german.when_label).toBe(machineEmail('de', 'when_label'))
    expect(payload.logger.warn).toHaveBeenCalled()
  })

  it('collapses concurrent resolutions in one request to a single read', async () => {
    const payload = stubPayload({ when_label: 'Quand' })
    const req = { context: {} } as never

    const [a, b, c] = await Promise.all([
      resolveEmailStrings({ payload, locale: 'fr', req }),
      resolveEmailStrings({ payload, locale: 'fr', req }),
      resolveEmailStrings({ payload, locale: 'fr', req }),
    ])

    // Memoizing the in-flight promise (not the resolved value) is what keeps
    // concurrent callers from each issuing their own findGlobal.
    const reads = (locale: string) =>
      payload.findGlobal.mock.calls.filter(([args]) => args.locale === locale).length
    expect(reads('fr')).toBe(1)
    expect(a.when_label).toBe('Quand')
    expect(b).toEqual(a)
    expect(c).toEqual(a)
  })

  it('caches per locale, not per request', async () => {
    const payload = stubPayload({})
    const req = { context: {} } as never

    await resolveEmailStrings({ payload, locale: 'fr', req })
    await resolveEmailStrings({ payload, locale: 'de', req })

    const reads = (locale: string) =>
      payload.findGlobal.mock.calls.filter(([args]) => args.locale === locale).length
    expect(reads('fr')).toBe(1)
    expect(reads('de')).toBe(1)
  })
})

describe('EMAIL_STRING_KEYS', () => {
  const leaves = collectTranslationLeaves(widgetSchema as TranslationsSchema)
  const PLURAL_FORM = /_(zero|one|two|few|many|other)$/

  /** The schema leaf a key is read from, plural families collapsed onto their base. */
  function declaredBy(key: string) {
    const base = key.replace(PLURAL_FORM, '')
    const path = key.startsWith('recurrence_')
      ? `event.recurrence.${key.slice('recurrence_'.length)}`
      : `emails.${key}`
    const basePath = key.startsWith('recurrence_') ? path : `emails.${base}`
    return (
      leaves.find((l) => l.path === path) ?? leaves.find((l) => l.path === basePath && l.plural)
    )
  }

  // Direction: EMAIL_STRING_KEYS ⊆ schema, so a key the schema dropped fails here.
  it('names only keys the atlas schema declares, plural families expanded', () => {
    const missing = EMAIL_STRING_KEYS.filter((key) => !declaredBy(key))
    expect(missing).toEqual([])
  })

  // Direction: schema ⊆ EMAIL_STRING_KEYS, so an `emails` key added to the
  // schema without being listed here (and so never reaching an email) fails.
  it('lists every key of the schema’s emails group', () => {
    const listed = new Set<string>(EMAIL_STRING_KEYS)
    const unlisted = leaves
      .filter((l) => l.path.startsWith('emails.'))
      .filter((l) => {
        const key = l.path.slice('emails.'.length)
        return l.plural
          ? !EMAIL_STRING_KEYS.some((k) => k.replace(PLURAL_FORM, '') === key)
          : !listed.has(key)
      })
    expect(unlisted.map((l) => l.path)).toEqual([])
  })

  it('has English for every key', () => {
    for (const key of EMAIL_STRING_KEYS) {
      expect(ENGLISH_EMAIL_STRINGS[key].trim(), key).not.toBe('')
    }
  })
})

describe('emailPreviewStrings', () => {
  it('takes the form’s words, and beneath a blank field what a reader would get', async () => {
    const payload = stubPayload(undefined)
    const strings = await emailPreviewStrings({ payload }, 'fr', {
      emails: { when_label: 'Quand', where_label: ' ' },
      event: { recurrence: { weekly_1: 'Chaque %{weekday}' } },
    })

    expect(stripMarks(strings.when_label)).toBe('Quand')
    expect(stripMarks(strings.where_label)).toBe(machineEmail('fr', 'where_label'))
    expect(stripMarks(strings.recurrence_weekly_1)).toBe('Chaque %{weekday}')
  })

  it('in English, puts the form over the schema’s default and reads no stored English', async () => {
    const payload = stubPayload({ when_label: 'Stored' })
    const strings = await emailPreviewStrings({ payload }, 'en', { emails: { where_label: '' } })

    expect(stripMarks(strings.when_label)).toBe(ENGLISH_EMAIL_STRINGS.when_label)
    expect(stripMarks(strings.where_label)).toBe(ENGLISH_EMAIL_STRINGS.where_label)
    expect(payload.findGlobal).not.toHaveBeenCalled()
  })
})
