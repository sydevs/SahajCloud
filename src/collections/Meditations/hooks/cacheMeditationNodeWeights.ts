import type { CollectionBeforeChangeHook } from 'payload'

import * as Sentry from '@sentry/nextjs'

import {
  getFrameDiagnosticsLogContext,
  normalizeMeditationFrames,
  reportMeditationNodeWeightsCacheError,
} from '@/lib/meditations/frames'
import { recomputeNodeCacheForMeditation } from '@/lib/meditations/nodeWeights'

/**
 * Computes `subtleSystemNodeWeights` and its `primaryNode` into the save in flight.
 *
 * Riding the save makes the cache correct rather than merely fresh: Payload
 * writes the main row and its `latest: true` version row from one `data` (#843).
 *
 * It recomputes on every save because the Frames cascade writes the main row
 * alone, leaving the `latest: true` version row pre-cascade — the next save
 * recombines from that row, which is why no version-row write is needed (#843).
 *
 * Never throws (#390): a compute failure clears both columns and reports.
 * `context.skipRecomputeNodeWeights` opts a deliberate writer out.
 */
export const cacheMeditationNodeWeights: CollectionBeforeChangeHook = async ({
  context,
  data,
  operation,
  originalDoc,
  req,
}) => {
  if (context?.skipRecomputeNodeWeights) return data

  const hasOwn = (key: string) => Object.prototype.hasOwnProperty.call(data, key)

  // This hook runs before the `frames` field's own beforeChange, so `data.frames`
  // is still whatever the client posted — `FrameListManager` sends the enriched
  // array back. The normalizer is what makes that shape safe to read.
  const frames = hasOwn('frames') ? data.frames : originalDoc?.frames
  const duration = hasOwn('duration') ? data.duration : originalDoc?.duration
  const normalized = normalizeMeditationFrames(frames)

  if (normalized.frames.length === 0) {
    data.subtleSystemNodeWeights = null
    data.primaryNode = null
    return data
  }

  // Manual span: the weight recompute is the intrinsic cost of a meditation
  // save. Wrapping it nests the auto-instrumented `pg` queries under
  // a named node so a trace attributes the cost to this hook. See issue #529
  // (Phase 1).
  return Sentry.startSpan(
    {
      name: 'meditations.cacheNodeWeights',
      op: 'payload.hook.beforeChange',
      attributes: {
        'meditation.id': originalDoc?.id ?? null,
        'frames.count': normalized.frames.length,
      },
    },
    async () => {
      try {
        Object.assign(
          data,
          await recomputeNodeCacheForMeditation(req.payload, { duration, frames }, req),
        )
      } catch (error) {
        data.subtleSystemNodeWeights = null
        data.primaryNode = null

        reportMeditationNodeWeightsCacheError({
          diagnostics: {
            operation,
            status: data._status,
            ...getFrameDiagnosticsLogContext(normalized),
          },
          error,
          meditationId: originalDoc?.id ?? 'new',
          payload: req.payload,
          reason: 'meditation-before-change',
          req,
        })
      }

      return data
    },
  )
}
