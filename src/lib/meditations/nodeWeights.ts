import type { Payload, PayloadRequest } from 'payload'

import { normalizeMeditationFrames } from '@/lib/meditations/frames'
import { SUBTLE_SYSTEM_NODE_OPTIONS } from '@/lib/subtleSystem'
import type { Frame, Meditation } from '@/payload-types'

/**
 * Pure helper that converts a meditation's frames timeline into a
 * `{ slug → on-screen seconds }` map, used to weight lecture clips by
 * topical overlap (see Meditations/endpoints/lectures.ts).
 *
 * Input contract:
 *   - `frames` are sorted by `timestamp` ascending. Each frame's on-screen
 *     window runs until the next frame's timestamp; the last frame extends
 *     to `duration`.
 *   - `subtleSystemNode` is either a populated object with a `slug`, an
 *     unpopulated id, or null. Only populated objects with a string `slug`
 *     contribute weight — unpopulated/null frames are skipped silently
 *     (the caller must populate at depth 1).
 *
 * Returns `{}` when frames are empty, duration ≤ 0, or no frames have a
 * populated node.
 */
export type FrameWithNode = {
  timestamp: number
  subtleSystemNode?: { slug?: string | null } | number | string | null
}

export function computeMeditationNodeWeights(args: {
  frames: FrameWithNode[]
  duration: number
}): Record<string, number> {
  const { frames, duration } = args
  if (!Array.isArray(frames) || frames.length === 0) return {}
  if (typeof duration !== 'number' || !(duration > 0)) return {}

  const weights: Record<string, number> = {}

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]
    const start = frame.timestamp
    const end = i + 1 < frames.length ? frames[i + 1].timestamp : duration

    const window = end - start
    if (!(window > 0)) continue

    const node = frame.subtleSystemNode
    const slug = node && typeof node === 'object' ? node.slug : null
    if (typeof slug !== 'string' || slug.length === 0) continue

    weights[slug] = (weights[slug] ?? 0) + window
  }

  return weights
}

/**
 * The slug a meditation spends the most on-screen time on, from its
 * `subtleSystemNodeWeights` map. `null` when no weight is a finite number.
 *
 * ⚠ A tie goes to the slug listed first in `SUBTLE_SYSTEM_NODE_OPTIONS`, never
 * to key order: the column is `jsonb`, which reorders keys on write, so the
 * in-memory map a save computes and the one a read gets back order differently.
 * Ranking by the list keeps the stored `primaryNode` and the virtual `title`
 * on the same node, and is what the backfill migration's SQL reproduces.
 */
export function meditationDominantNode(weights: unknown): string | null {
  if (!weights || typeof weights !== 'object') return null

  const rank = (slug: string) => {
    const index = SUBTLE_SYSTEM_NODE_OPTIONS.findIndex((option) => option.value === slug)
    return index === -1 ? SUBTLE_SYSTEM_NODE_OPTIONS.length : index
  }

  const [top] = Object.entries(weights as Record<string, unknown>)
    .filter((entry): entry is [string, number] => Number.isFinite(entry[1]))
    .sort(
      ([slugA, a], [slugB, b]) => b - a || rank(slugA) - rank(slugB) || (slugA < slugB ? -1 : 1),
    )

  return top?.[0] ?? null
}

/** The two derived columns a meditation's frames produce, written together. */
export type MeditationNodeCache = {
  subtleSystemNodeWeights: Record<string, number>
  /** The `subtle-system-nodes` id of {@link meditationDominantNode}'s slug. */
  primaryNode: number | null
}

/**
 * Recompute both derived columns for `meditation` from its current `frames`
 * and `duration`. The node ids come off the same frame read the weights do, so
 * no second query resolves the dominant slug.
 */
export async function recomputeNodeCacheForMeditation(
  payload: Payload,
  meditation: Pick<Meditation, 'duration' | 'frames'>,
  req?: PayloadRequest,
): Promise<MeditationNodeCache> {
  const frames = await readFrameNodes(payload, meditation, req)
  const weights = computeMeditationNodeWeights({ frames, duration: meditation.duration ?? 0 })
  const dominant = meditationDominantNode(weights)
  const node = frames.find(
    (frame) =>
      typeof frame.subtleSystemNode === 'object' && frame.subtleSystemNode?.slug === dominant,
  )?.subtleSystemNode

  return {
    subtleSystemNodeWeights: weights,
    primaryNode: node && typeof node === 'object' ? node.id : null,
  }
}

type PopulatedFrame = {
  timestamp: number
  subtleSystemNode: NonNullable<Frame['subtleSystemNode']> | null
}

/**
 * The meditation's keyframes in timeline order, each with its Frame's
 * `subtleSystemNode` populated (one bulk read at depth 1). Empty when there are
 * no frames or no positive `duration`, which {@link computeMeditationNodeWeights}
 * also answers with `{}`.
 */
async function readFrameNodes(
  payload: Payload,
  meditation: Pick<Meditation, 'duration' | 'frames'>,
  req?: PayloadRequest,
): Promise<PopulatedFrame[]> {
  const { frames } = normalizeMeditationFrames(meditation.frames)
  if (frames.length === 0) return []
  if (typeof meditation.duration !== 'number' || meditation.duration <= 0) return []

  const frameIds = [...new Set(frames.map((f) => f.id))]

  const { docs: frameDocs } = await payload.find({
    collection: 'frames',
    where: { id: { in: frameIds } },
    limit: frameIds.length,
    depth: 1,
    pagination: false,
    select: {
      subtleSystemNode: true,
    },
    req,
  })

  const frameMap = new Map<number, Frame>(frameDocs.map((d) => [d.id, d as Frame]))

  return frames
    .map((f) => ({
      timestamp: f.timestamp,
      subtleSystemNode: frameMap.get(f.id)?.subtleSystemNode ?? null,
    }))
    .sort((a, b) => a.timestamp - b.timestamp)
}

/**
 * The subtle-system-node weights for `meditation`, recomputed from its current
 * `frames` and `duration`. `{}` for a meditation with no frames or no nodes.
 */
export async function recomputeWeightsForMeditation(
  payload: Payload,
  meditation: Pick<Meditation, 'duration' | 'frames'>,
  req?: PayloadRequest,
): Promise<Record<string, number>> {
  return (await recomputeNodeCacheForMeditation(payload, meditation, req)).subtleSystemNodeWeights
}

/**
 * Score a meditation's topical overlap with a set of subtle-system-node slugs
 * (typically the nodes tagged on a lecture): the sum of the meditation's cached
 * on-screen seconds (`subtleSystemNodeWeights`) across those slugs.
 *
 * `weights` is the meditation's `subtleSystemNodeWeights` map (or the loose JSON
 * value straight off the doc — non-object/null yields `0`). Slugs missing from
 * the map, or mapped to a non-finite value, contribute `0`. Returns `0` when
 * there is no overlap, so callers can drop non-matching candidates with `<= 0`.
 */
export function scoreMeditationByNodes(weights: unknown, slugs: Iterable<string>): number {
  if (!weights || typeof weights !== 'object') return 0
  const map = weights as Record<string, unknown>
  let score = 0
  for (const slug of slugs) {
    const w = map[slug]
    if (typeof w === 'number' && Number.isFinite(w)) score += w
  }
  return score
}
