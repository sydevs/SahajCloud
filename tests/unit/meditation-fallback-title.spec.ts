import { describe, expect, it } from 'vitest'

import { meditationTitleFromWeights } from '@/collections/Meditations/hooks/fallbackTitle'
import { meditationDominantNode } from '@/lib/meditations/nodeWeights'

describe('meditationTitleFromWeights', () => {
  it('returns null when there are no weights', () => {
    expect(meditationTitleFromWeights(undefined)).toBeNull()
    expect(meditationTitleFromWeights(null)).toBeNull()
    expect(meditationTitleFromWeights({})).toBeNull()
  })

  it('returns null for non-object inputs', () => {
    expect(meditationTitleFromWeights('anahat')).toBeNull()
    expect(meditationTitleFromWeights(42)).toBeNull()
  })

  it('builds the title from a single node label', () => {
    expect(meditationTitleFromWeights({ anahat: 42 })).toBe('Meditation for Anahat')
  })

  it('picks the highest-weighted node', () => {
    expect(meditationTitleFromWeights({ mooladhara: 10, anahat: 30, sahasrara: 20 })).toBe(
      'Meditation for Anahat',
    )
  })

  it('maps channel slugs to their human labels', () => {
    expect(meditationTitleFromWeights({ pingala: 5 })).toBe('Meditation for Right Channel')
    expect(meditationTitleFromWeights({ ida: 5 })).toBe('Meditation for Left Channel')
    expect(meditationTitleFromWeights({ sushumna: 5 })).toBe('Meditation for Center Channel')
  })

  it('ignores non-numeric weights', () => {
    expect(meditationTitleFromWeights({ anahat: 'lots', nabhi: 5 })).toBe('Meditation for Nabhi')
    expect(meditationTitleFromWeights({ anahat: 'lots', nabhi: null })).toBeNull()
  })

  it('falls back to the raw slug for an unknown node', () => {
    expect(meditationTitleFromWeights({ mystery: 5 })).toBe('Meditation for mystery')
  })

  it('words the node listed first on a weight tie', () => {
    expect(meditationTitleFromWeights({ agnya: 10, anahat: 10 })).toBe('Meditation for Anahat')
  })
})

describe('meditationDominantNode', () => {
  it('returns null when there are no usable weights', () => {
    expect(meditationDominantNode(undefined)).toBeNull()
    expect(meditationDominantNode({})).toBeNull()
    expect(meditationDominantNode('anahat')).toBeNull()
    expect(meditationDominantNode({ anahat: 'lots' })).toBeNull()
    expect(meditationDominantNode({ anahat: Number.NaN })).toBeNull()
  })

  it('answers the raw slug, known or not', () => {
    expect(meditationDominantNode({ mooladhara: 10, anahat: 30 })).toBe('anahat')
    expect(meditationDominantNode({ mystery: 5 })).toBe('mystery')
  })

  // jsonb reorders keys on write, so the map a save computes and the one a read
  // gets back reach a tie in different orders. Both must pick the same node, or
  // the stored `primaryNode` and the virtual `title` name different ones.
  it('breaks a tie by the node list, whatever order the keys arrive in', () => {
    expect(meditationDominantNode({ agnya: 10, anahat: 10 })).toBe('anahat')
    expect(meditationDominantNode({ anahat: 10, agnya: 10 })).toBe('anahat')
    expect(meditationDominantNode({ sushumna: 5, ida: 5 })).toBe('ida')
    expect(meditationDominantNode({ mystery: 5, ida: 5 })).toBe('ida')
  })

  it('is the node the English title words', () => {
    const weights = { mooladhara: 4, pingala: 9, anahat: 7 }
    expect(meditationDominantNode(weights)).toBe('pingala')
    expect(meditationTitleFromWeights(weights)).toBe('Meditation for Right Channel')
  })

  // A label read off an object keyed by the stored slugs once answered the
  // function's own source text for an inherited `Object` key.
  it('never resolves an inherited Object key as a label', () => {
    expect(meditationTitleFromWeights({ toString: 5 })).toBe('Meditation for toString')
    expect(meditationTitleFromWeights({ constructor: 5 })).toBe('Meditation for constructor')
  })
})
