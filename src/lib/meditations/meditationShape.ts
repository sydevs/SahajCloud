import type { PayloadLogger, PopulateType } from 'payload'

import type { SubtleSystemNodeSlug } from '@/lib/subtleSystem'
import { resolveThumbnailUrl } from '@/lib/utilities/thumbnailUrl'
import type { Meditation, MeditationsSelect, Narrator } from '@/payload-types'

/**
 * Bounded include-mode `select` covering exactly the fields {@link shapeMeditation}
 * reads. Pass it to any internal `depth ≥ 1` meditations read that only builds cards,
 * such as the candidate pool in `/api/lectures/:id/related-meditations`. An
 * include-mode select strips unselected fields *before* `afterRead` runs, so the
 * per-row virtual-field hooks — `tagAssignments` (≈4 user-choices queries/row) and
 * `frames` enrichment — never fire. Without it a card read is an N+1 over the pool (#541).
 *
 * `subtleSystemNodeWeights` is here for a reader, not a hook: `scoreMeditationByNodes`
 * reads the weights. `virtualFieldsPlugin` restores a virtual field's declared input (#1084).
 */
export const MEDITATION_CARD_SELECT = {
  title: true,
  primaryNode: true,
  duration: true,
  durationMinutes: true,
  thumbnail: true,
  narrator: true,
  subtleSystemNodeWeights: true,
} satisfies MeditationsSelect<true>

/**
 * Pass beside {@link MEDITATION_CARD_SELECT}: `primaryNode` populated whole
 * would also run the node's `lectures` and `frames` joins for every card.
 */
export const MEDITATION_CARD_POPULATE = {
  'subtle-system-nodes': { slug: true, name: true },
} satisfies PopulateType

/**
 * Flat, card-ready shape for a meditation returned from the related-content
 * endpoints (e.g. /api/lectures/:id/related-meditations).
 *
 * `title` is the *public* virtual title derived from the dominant subtle-system node,
 * never the internal `label`. {@link shapeMeditation} returns `null` rather than a card
 * missing `title`, `durationMinutes` or `thumbnailUrl`, so no consumer shows a
 * placeholder or an internal name. `narratorName` is `null` when unpopulated.
 *
 * `primaryNode` carries that node's name in the requested locale, for a consumer
 * wording the meditation in the visitor's language.
 */
export type MeditationCardData = {
  id: number
  title: string
  primaryNode: { slug: SubtleSystemNodeSlug; name: string | null } | null
  durationMinutes: number
  thumbnailUrl: string
  narratorName: string | null
}

/**
 * Shape a Meditation record into a `MeditationCardData` for the card-facing
 * endpoints. Requires `depth ≥ 1` so `thumbnail` is a populated `Image` (for
 * its CDN `url`) and `narrator` is a populated `Narrator` (for its `name`); the
 * virtual `title` / `durationMinutes` fields must have been read (they are
 * computed by afterRead hooks on a normal `find`/`findByID`).
 *
 * Returns `null` when the public `title`, `durationMinutes`, or a thumbnail URL
 * is missing — the endpoint filters these out so every returned card is
 * complete.
 */
export function shapeMeditation(
  meditation: Meditation,
  logger?: Pick<PayloadLogger, 'warn'>,
): MeditationCardData | null {
  const title = meditation.title
  const durationMinutes = meditation.durationMinutes
  const thumbnailUrl = resolveThumbnailUrl({ override: meditation.thumbnail })

  if (!title || typeof durationMinutes !== 'number' || !thumbnailUrl) {
    logger?.warn({
      msg: 'Meditation missing card fields (title/durationMinutes/thumbnail) — skipping',
      meditationId: meditation.id,
      hasTitle: !!title,
      hasDurationMinutes: typeof durationMinutes === 'number',
      hasThumbnail: !!thumbnailUrl,
    })
    return null
  }

  const narrator = meditation.narrator
  const narratorName = narrator && typeof narrator === 'object' ? (narrator as Narrator).name : null
  const node = meditation.primaryNode
  const primaryNode =
    node && typeof node === 'object' ? { slug: node.slug, name: node.name ?? null } : null

  return {
    id: meditation.id,
    title,
    primaryNode,
    durationMinutes,
    thumbnailUrl,
    narratorName,
  }
}
