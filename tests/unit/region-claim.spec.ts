import type { EmbedMountObservation } from '../../src/lib/clients/embedMetadata'

import { describe, expect, it } from 'vitest'

import { cannotHoldRegion } from '../../src/lib/clients/regionClaim'

const SITE = { domain: 'sahajayoga.ca', page: '/free-classes' }

const reported = (observed: Partial<EmbedMountObservation>) => ({
  'https://sahajayoga.ca/free-classes': {
    mode: 'inline' as const,
    topLevel: true,
    urlWritable: true,
    paramPersisted: true,
    routing: 'path' as const,
    lastSeen: '2026-12-01T00:00:00.000Z',
    ...observed,
  },
})

describe('cannotHoldRegion', () => {
  it('is true for an iframe, reported or not', () => {
    expect(cannotHoldRegion({ site: { ...SITE, track: 'iframe' }, embedMetadata: undefined })).toBe(
      true,
    )
  })

  it('is true for a page whose latest report cannot give each class its own link', () => {
    expect(cannotHoldRegion({ site: SITE, embedMetadata: reported({ urlWritable: false }) })).toBe(
      true,
    )
  })

  it('is false before any report, and for a map that can', () => {
    expect(cannotHoldRegion({ site: SITE, embedMetadata: undefined })).toBe(false)
    expect(cannotHoldRegion({ site: SITE, embedMetadata: reported({}) })).toBe(false)
  })
})
