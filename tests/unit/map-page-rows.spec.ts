/**
 * "Your map pages" as data (sydevs/SahajAtlasWeb#667): one row per language, the page picked
 * for it, and what the checks found there.
 */
import { describe, expect, it } from 'vitest'

import {
  mapPageRows,
  mapPagesVerdict,
  pageStatus,
} from '@/components/admin/InstallGuide/model/mapPageRows'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import { CANONICAL_FAILURE_LIMIT } from '@/lib/clients/verification'
import type { ClientLanguagePageChoices, ClientMapPages } from '@/payload-types'

const SITE = { domain: 'sahajayoga.ca', page: '/classes' }

const report = (locale: string): EmbedMetadata[string] => ({
  mode: 'inline',
  topLevel: true,
  urlWritable: true,
  paramPersisted: true,
  routing: 'path',
  lastSeen: '2026-12-09',
  locale,
})

/** One page's stored record, as a check writes it. */
const page = (
  mount: string,
  extra: {
    locale?: string
    at?: null | string
    base?: null | string
    routing?: 'path' | 'query'
    failureCount?: number
  } = {},
) => ({
  verified: {
    domain: 'sahajayoga.ca',
    mount,
    widgetVersion: 3,
    at: extra.at ?? '2026-12-01',
    locale: extra.locale,
    base: extra.base ?? null,
    home: null,
  },
  failureCount: extra.failureCount ?? 0,
  attempts: [],
  ...(extra.routing
    ? { routingProbe: { at: '2026-12-01', verdict: extra.routing, failedAttempts: 0 } }
    : {}),
})

const rows = (input: {
  pages?: ClientMapPages
  choices?: ClientLanguagePageChoices
  site?: typeof SITE
  embedMetadata?: EmbedMetadata
}) => {
  const site = input.site ?? SITE
  return mapPageRows({
    site: { ...site, languagePages: input.choices },
    language: 'en',
    systemMeta: {
      embedMetadata: input.embedMetadata,
      // The atlas address's own record sits in the same store as every other page's.
      pages: { [`https://${site.domain}${site.page}`]: page(site.page), ...input.pages },
    },
  })
}

describe('mapPageRows', () => {
  it('lists nothing while the setup page is the only page', () => {
    expect(rows({})).toEqual([])
  })

  it('puts the default language first, its pick being the setup page', () => {
    const list = rows({
      pages: {
        'https://sahajayoga.ca/fr/cours': page('/fr/cours', { locale: 'fr' }),
        'https://sahajayoga.ca/en/other': page('/en/other', { locale: 'en' }),
      },
    })
    expect(list.map((row) => [row.locale, row.isDefault])).toEqual([
      ['en', true],
      ['fr', false],
    ])
    expect(list[0].options.map((option) => option.mount)).toEqual(['/classes', '/en/other'])
    // Ordered by address, not by which one is the setup page.
    const moved = rows({
      site: { ...SITE, page: '/en/other' },
      pages: { 'https://sahajayoga.ca/classes': page('/classes', { locale: 'en' }) },
    })
    expect(moved[0].options.map((option) => option.mount)).toEqual(['/classes', '/en/other'])
    expect(list[0].selected).toMatchObject({ mount: '/classes', health: 'live' })
    expect(list[1].selected).toMatchObject({ mount: '/fr/cours', health: 'live' })
  })

  it('offers a reported page before any check, and a pick of it is unchecked', () => {
    const [, fr] = rows({
      embedMetadata: { 'https://sahajayoga.ca/fr/cours': report('fr') },
      choices: { fr: '/fr/cours' },
    })
    expect(fr.selected.health).toBe('unchecked')
  })

  it('reads each stored state, and counts what needs the volunteer as problems', () => {
    const list = rows({
      pages: {
        'https://sahajayoga.ca/fr/cours': page('/fr/cours', { locale: 'fr', failureCount: 1 }),
        'https://sahajayoga.ca/es/clases': page('/es/clases', {
          locale: 'es',
          failureCount: CANONICAL_FAILURE_LIMIT,
        }),
        'https://sahajayoga.ca/de/kurse': page('/de/kurse', {
          locale: 'de',
          routing: 'query',
          base: '/de/kurse',
        }),
      },
    })
    expect(Object.fromEntries(list.map((row) => [row.locale, row.selected.health]))).toEqual({
      en: 'live',
      de: 'query-only',
      fr: 'failing',
      es: 'stopped',
    })
    expect(mapPagesVerdict(list).problems).toHaveLength(3)
    // Only a page the check can no longer find may be removed.
    expect(
      list.flatMap((row) => row.options.filter((o) => o.removable).map((o) => o.mount)),
    ).toEqual(['/fr/cours', '/es/clases'])
    expect(mapPagesVerdict(list).state).toBe('fail')
  })

  it('is unchecked, not failed, while a pick waits on tonight’s check', () => {
    const list = rows({
      embedMetadata: { 'https://sahajayoga.ca/fr/cours': report('fr') },
    })
    expect(mapPagesVerdict(list).problems).toEqual([])
    expect(mapPagesVerdict(list).state).toBe('unknown')
  })
})

describe('a page the site named', () => {
  it('gets its own language row, Pending, with no visit to it', () => {
    const rows = mapPageRows({
      site: SITE,
      language: 'en',
      systemMeta: {
        embedMetadata: { 'https://sahajayoga.ca/classes': report('en') },
        nominatedPages: {
          'https://sahajayoga.ca/nl/lessen': { locale: 'nl', lastSeen: '2026-12-09' },
        },
      },
    })
    const dutch = rows.find(({ locale }) => locale === 'nl')
    expect(dutch?.selected.address).toBe('sahajayoga.ca/nl/lessen')
    expect(dutch && pageStatus(dutch)).toMatchObject({ word: 'Pending', tone: 'quiet' })
  })

  it('is not a problem the volunteer has to answer', () => {
    // Tonight's check answers it, so the card must not light up for a page nobody
    // has been asked to do anything about.
    const rows = mapPageRows({
      site: SITE,
      language: 'en',
      systemMeta: {
        embedMetadata: { 'https://sahajayoga.ca/classes': report('en') },
        nominatedPages: {
          'https://sahajayoga.ca/nl/lessen': { locale: 'nl', lastSeen: '2026-12-09' },
        },
      },
    })
    expect(mapPagesVerdict(rows).problems).toEqual([])
  })
})
