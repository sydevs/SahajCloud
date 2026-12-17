import type { CollectionAfterChangeHook } from 'payload'

import * as Sentry from '@sentry/nextjs'
import { extractID } from 'payload/shared'

import {
  getFrameDiagnosticsLogContext,
  normalizeMeditationFrames,
  persistMeditationNodeWeightsCache,
  reportMeditationNodeWeightsCacheError,
} from '@/lib/meditations/frames'
import {
  recomputeNodeCacheForMeditation,
  type MeditationNodeCache,
} from '@/lib/meditations/nodeWeights'
import type { Meditation } from '@/payload-types'

/**
 * Recompute `subtleSystemNodeWeights` and `primaryNode` on every meditation that
 * uses this frame. A full-table scan, because `frames` is a JSON column; fine
 * while the active scale stays small, revisit past a few thousand meditations.
 *
 * The one node-weights writer with no save of its own to ride, so it goes through
 * `persistMeditationNodeWeightsCache`, whose DB-adapter bypass keeps a derived
 * write from restamping `updatedAt` on every meditation using the frame. It
 * reaches the main row alone; the meditation's next published save realigns its
 * `latest: true` version row (#843).
 */
export const cascadeFrameNodeChange: CollectionAfterChangeHook = async ({
  doc,
  previousDoc,
  req,
  operation,
}) => {
  if (operation !== 'update') return doc

  const before = previousDoc?.subtleSystemNode ? extractID(previousDoc.subtleSystemNode) : null
  const after = doc?.subtleSystemNode ? extractID(doc.subtleSystemNode) : null
  if (before === after) return doc

  const changedFrameId = typeof doc.id === 'number' ? doc.id : Number(doc.id)
  if (!Number.isSafeInteger(changedFrameId)) return doc

  // Manual span: this full-table meditations scan + per-doc recompute is the
  // expensive part of a Frame node change. Wrapping it as an active span nests
  // the auto-instrumented `pg` queries underneath a single named node, so a
  // trace shows the cascade cost at a glance. See issue #529 (Phase 1).
  return Sentry.startSpan(
    {
      name: 'frames.cascadeNodeChange',
      op: 'payload.hook.afterChange',
      attributes: { 'frame.id': changedFrameId },
    },
    async (span) => {
      const { docs } = await req.payload.find({
        collection: 'meditations',
        limit: 0,
        depth: 0,
        pagination: false,
        locale: 'all',
        req,
      })

      const affected = (docs as Meditation[])
        .map((meditation) => ({
          meditation,
          normalized: normalizeMeditationFrames(meditation.frames),
        }))
        .filter(({ normalized }) => normalized.frames.some((f) => f.id === changedFrameId))

      span.setAttribute('meditations.scanned', docs.length)
      span.setAttribute('meditations.affected', affected.length)

      if (affected.length === 0) return doc

      for (const { meditation, normalized } of affected) {
        const diagnostics = {
          frameId: doc.id,
          operation,
          status: meditation._status,
          ...getFrameDiagnosticsLogContext(normalized),
        }

        let cache: MeditationNodeCache
        try {
          cache = await recomputeNodeCacheForMeditation(req.payload, meditation, req)
        } catch (error) {
          reportMeditationNodeWeightsCacheError({
            payload: req.payload,
            req,
            meditationId: meditation.id,
            reason: 'frame-cascade-recompute',
            diagnostics,
            error,
          })
          continue
        }

        await persistMeditationNodeWeightsCache({
          payload: req.payload,
          meditationId: meditation.id,
          cache,
          reason: 'frame-cascade',
          diagnostics,
          req,
          locale: meditation.locale ?? undefined,
        })
      }

      return doc
    },
  )
}
