import type { EmbedMountObservation } from '../../src/lib/clients/embedMetadata'
import type { ClientEmbedMetadata } from '../../src/payload-types'

import { describe, expect, it } from 'vitest'

import { regionClaim } from '../../src/lib/clients/regionClaim'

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

const claim = (
  client: Partial<Parameters<typeof regionClaim>[0]> & {
    embedMetadata?: ClientEmbedMetadata
  },
) => {
  const { embedMetadata, ...rest } = client
  return regionClaim({
    enabled: false,
    region: null,
    canonical: undefined,
    ...rest,
    systemMeta: { embedMetadata },
  })
}

describe('regionClaim', () => {
  it('is never for an iframe, reported or not', () => {
    expect(claim({ site: { ...SITE, track: 'iframe' }, embedMetadata: undefined })).toBe('never')
  })

  it('is never for a page whose latest report cannot give each class its own link', () => {
    expect(claim({ site: SITE, embedMetadata: reported({ urlWritable: false }) })).toBe('never')
  })

  it('is not-yet before any report, and for a map that can but is not confirmed', () => {
    expect(claim({ site: SITE, embedMetadata: undefined })).toBe('not-yet')
    expect(claim({ site: SITE, embedMetadata: reported({}) })).toBe('not-yet')
  })
})
