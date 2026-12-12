/**
 * "Your map pages" as data (sydevs/SahajAtlasWeb#667): one row per language, the page picked
 * for it, and what the checks found there.
 */
import { describe, expect, it } from 'vitest'

import { mapPageRows, mapPagesVerdict } from '@/components/admin/InstallGuide/mapPageRows'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { CanonicalVerification } from '@/lib/clients/verification'
import { CANONICAL_FAILURE_LIMIT, EMPTY_VERIFICATION } from '@/lib/clients/verification'
import type { ClientLanguagePageChoices, ClientLanguagePages } from '@/payload-types'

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

const VERIFIED: CanonicalVerification = {
  ...EMPTY_VERIFICATION,
  verified: { domain: 'sahajayoga.ca', mount: '/classes', widgetVersion: 3, at: '2026-12-01' },
}

const rows = (input: {
  pages?: ClientLanguagePages
  choices?: ClientLanguagePageChoices
  site?: typeof SITE
  embedMetadata?: EmbedMetadata
}) =>
  mapPageRows({
    site: { ...(input.site ?? SITE), languagePages: input.choices },
    language: 'en',
    embedMetadata: input.embedMetadata,
    canonical: { pages: input.pages, verification: VERIFIED },
  })

describe('mapPageRows', () => {
  it('lists nothing while the setup page is the only page', () => {
    expect(rows({})).toEqual([])
  })

  it('puts the default language first, its pick being the setup page', () => {
    const list = rows({
      pages: {
        'https://sahajayoga.ca/fr/cours': { locale: 'fr', verifiedAt: '2026-12-01' },
        'https://sahajayoga.ca/en/other': { locale: 'en', verifiedAt: '2026-12-01' },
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
      pages: { 'https://sahajayoga.ca/classes': { locale: 'en', verifiedAt: '2026-12-01' } },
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
        'https://sahajayoga.ca/fr/cours': {
          locale: 'fr',
          verifiedAt: '2026-12-01',
          failureCount: 1,
        },
        'https://sahajayoga.ca/es/clases': {
          locale: 'es',
          verifiedAt: null,
          failureCount: CANONICAL_FAILURE_LIMIT,
        },
        'https://sahajayoga.ca/de/kurse': {
          locale: 'de',
          verifiedAt: '2026-12-01',
          routing: 'query',
          base: '/de/kurse',
        },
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
