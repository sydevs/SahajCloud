import { describe, expect, it, vi } from 'vitest'

import { shapeMeditation, type MeditationCardData } from '@/lib/meditations/meditationShape'
import type { Image, Meditation, Narrator } from '@/payload-types'

const img = (url: string) => ({ id: 1, url }) as unknown as Image
const narrator = (name: string) => ({ id: 2, name }) as unknown as Narrator

/**
 * A complete, shapeable meditation; override individual fields per case.
 *
 * The overrides are nullable where `Meditation` is not: `thumbnail` is required
 * on write, and a read still answers `null` for a row stored before that — which
 * is the case the shaper guards.
 */
function makeMeditation(overrides: { [K in keyof Meditation]?: Meditation[K] | null }): Meditation {
  return {
    id: 10,
    title: 'Meditation for Anahat',
    titleNode: 'anahat',
    durationMinutes: 12,
    thumbnail: img('https://cdn.example/thumb.jpg'),
    narrator: narrator('Jane'),
    ...overrides,
  } as unknown as Meditation
}

describe('shapeMeditation', () => {
  it('maps a complete meditation to a flat card', () => {
    const card = shapeMeditation(makeMeditation({}))
    expect(card).toEqual({
      id: 10,
      title: 'Meditation for Anahat',
      titleNode: 'anahat',
      durationMinutes: 12,
      thumbnailUrl: 'https://cdn.example/thumb.jpg',
      narratorName: 'Jane',
    } satisfies MeditationCardData)
  })

  // The field is virtual, so an include-mode `select` that dropped it would
  // leave it undefined rather than null — and the card declares it present.
  it('emits titleNode: null when the meditation carries no node', () => {
    expect(shapeMeditation(makeMeditation({ titleNode: null }))?.titleNode).toBeNull()
    expect(shapeMeditation(makeMeditation({ titleNode: undefined }))?.titleNode).toBeNull()
  })

  it('returns null when the public title is missing (never falls back to a label)', () => {
    expect(shapeMeditation(makeMeditation({ title: null }))).toBeNull()
    expect(shapeMeditation(makeMeditation({ title: undefined }))).toBeNull()
    expect(shapeMeditation(makeMeditation({ title: '' }))).toBeNull()
  })

  it('returns null when durationMinutes is not a number', () => {
    expect(shapeMeditation(makeMeditation({ durationMinutes: null }))).toBeNull()
    expect(shapeMeditation(makeMeditation({ durationMinutes: undefined }))).toBeNull()
  })

  it('returns null when the thumbnail cannot resolve a URL', () => {
    expect(shapeMeditation(makeMeditation({ thumbnail: null }))).toBeNull()
    // A depth:0 raw id carries no url to extract.
    expect(shapeMeditation(makeMeditation({ thumbnail: 99 }))).toBeNull()
  })

  it('emits narratorName: null when the narrator relationship is not populated', () => {
    const card = shapeMeditation(makeMeditation({ narrator: 7 }))
    expect(card).not.toBeNull()
    expect(card?.narratorName).toBeNull()
  })

  it('warns (does not throw) when it drops an incomplete meditation', () => {
    const warn = vi.fn()
    const card = shapeMeditation(makeMeditation({ title: null }), { warn })
    expect(card).toBeNull()
    expect(warn).toHaveBeenCalledOnce()
  })
})
