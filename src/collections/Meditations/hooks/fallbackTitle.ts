import type { FieldHook } from 'payload'

import { meditationDominantNode } from '@/lib/meditations/nodeWeights'
import { subtleSystemNodeLabel } from '@/lib/subtleSystem'

/**
 * The English auto-generated fallback title for a meditation, worded from the
 * node `meditationDominantNode` picks — the same one stored in `primaryNode`.
 *
 * `null` when there are no usable weights, so the front-end can fall back to
 * its own composed label.
 */
export function meditationTitleFromWeights(weights: unknown): string | null {
  const topSlug = meditationDominantNode(weights)
  if (topSlug === null) return null

  return `Meditation for ${subtleSystemNodeLabel(topSlug)}`
}

/**
 * afterRead hook for the virtual `title` field. Reads the cached
 * `subtleSystemNodeWeights` JSON off the meditation document — no extra DB
 * round-trip.
 */
export const fallbackTitleAfterRead: FieldHook = ({ data }) =>
  meditationTitleFromWeights(data?.subtleSystemNodeWeights)
