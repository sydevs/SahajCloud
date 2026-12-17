/**
 * Centralized frame normalization for the Meditations `frames` JSON field, read by
 * the field hooks (`src/collections/Meditations/Meditations.ts`),
 * `cacheMeditationNodeWeights` and the Frames cascade. `normalizeMeditationFrames`
 * is idempotent.
 *
 * A meditation's own save carries the derived `subtleSystemNodeWeights` in its
 * `beforeChange` data, so payload writes the cache itself.
 * `persistMeditationNodeWeightsCache` is for the one writer with no save to ride,
 * the Frames cascade; it writes best-effort, never failing that save (#390).
 */
import type { Payload, PayloadRequest } from 'payload'

import { z } from 'zod'

import type { MeditationNodeCache } from '@/lib/meditations/nodeWeights'
import { capture } from '@/plugins/sentry/capture'
import type { KeyframeDefinition } from '@/types/frames'

/**
 * What `Meditations.frames` holds: keyframes, each naming a frame and when it appears.
 *
 * **This types the column; it does not gate a save.** A field's `beforeChange`
 * hooks run before its `validate`
 * (`payload/dist/fields/hooks/beforeChange/promise.js`), and this field's hook
 * reduces every entry to exactly `{ id, timestamp }`, so by the time the schema
 * sees a value it always matches. What it buys is the generated type.
 *
 * Entries stay open because `afterRead` enriches each keyframe with the whole
 * Frame document, and `FrameListManager` posts that enriched array straight back.
 */
export const meditationFramesSchema = z.array(
  z.looseObject({
    id: z.union([z.int(), z.string()]).describe('The Frame document id.'),
    timestamp: z.number().describe('Seconds into the meditation.'),
  }),
)

/**
 * `Meditations.subtleSystemNodeWeights`: the cached `{ slug → on-screen
 * seconds }` map built by `computeMeditationNodeWeights`. Written only by the
 * meditation's own save and the cascade from Frames, so the schema can be closed
 * on the value type while staying open on the keys — the keys are subtle-system
 * node slugs, which live in the `subtle-system` collection rather than in code.
 *
 * `null` is a legal write — the cache is cleared by setting the column to null —
 * so the generated type has to carry it. Payload's built-in validator skips
 * `null` before Ajv, so this changes no save.
 */
export const meditationNodeWeightsSchema = z.record(z.string(), z.number()).nullable()

type FrameNormalizationIssue =
  | 'invalid-id'
  | 'invalid-timestamp'
  | 'missing-id'
  | 'missing-timestamp'
  | 'negative-timestamp'
  | 'non-object'
  | 'not-array'

export type FrameNormalizationDiagnostics = {
  droppedCount: number
  frameCount: number
  invalidFrameReasons: Partial<Record<FrameNormalizationIssue, number>>
  normalizedFrameCount: number
}

export type NormalizedFramesResult = {
  diagnostics: FrameNormalizationDiagnostics
  frames: NormalizedKeyframe[]
}

type NormalizedKeyframe = {
  id: number
  timestamp: number
}

const incrementIssue = (
  issues: Partial<Record<FrameNormalizationIssue, number>>,
  issue: FrameNormalizationIssue,
) => {
  issues[issue] = (issues[issue] ?? 0) + 1
}

const parseFrameID = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }

  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.length === 0) return null

    const parsed = Number(trimmed)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }

  return null
}

const buildDiagnostics = (
  frameCount: number,
  frames: NormalizedKeyframe[],
  invalidFrameReasons: Partial<Record<FrameNormalizationIssue, number>>,
): FrameNormalizationDiagnostics => ({
  droppedCount: frameCount - frames.length,
  frameCount,
  invalidFrameReasons,
  normalizedFrameCount: frames.length,
})

export function normalizeMeditationFrames(value: unknown): NormalizedFramesResult {
  const invalidFrameReasons: Partial<Record<FrameNormalizationIssue, number>> = {}

  if (!Array.isArray(value)) {
    if (value !== undefined && value !== null) {
      incrementIssue(invalidFrameReasons, 'not-array')
    }

    return {
      diagnostics: buildDiagnostics(0, [], invalidFrameReasons),
      frames: [],
    }
  }

  const frames: NormalizedKeyframe[] = []

  for (const item of value) {
    if (!item || typeof item !== 'object') {
      incrementIssue(invalidFrameReasons, 'non-object')
      continue
    }

    const frame = item as { id?: unknown; timestamp?: unknown }
    if (frame.id === undefined || frame.id === null || frame.id === '') {
      incrementIssue(invalidFrameReasons, 'missing-id')
      continue
    }

    const id = parseFrameID(frame.id)
    if (id === null) {
      incrementIssue(invalidFrameReasons, 'invalid-id')
      continue
    }

    if (frame.timestamp === undefined || frame.timestamp === null) {
      incrementIssue(invalidFrameReasons, 'missing-timestamp')
      continue
    }

    if (typeof frame.timestamp !== 'number' || !Number.isFinite(frame.timestamp)) {
      incrementIssue(invalidFrameReasons, 'invalid-timestamp')
      continue
    }

    if (frame.timestamp < 0) {
      incrementIssue(invalidFrameReasons, 'negative-timestamp')
      continue
    }

    frames.push({ id, timestamp: frame.timestamp })
  }

  frames.sort((a, b) => a.timestamp - b.timestamp)

  return {
    diagnostics: buildDiagnostics(value.length, frames, invalidFrameReasons),
    frames,
  }
}

export function normalizeMeditationFramesForStorage(value: unknown): KeyframeDefinition[] {
  return normalizeMeditationFrames(value).frames
}

export function hasFrameNormalizationIssues(diagnostics: FrameNormalizationDiagnostics): boolean {
  return diagnostics.droppedCount > 0 || Object.keys(diagnostics.invalidFrameReasons).length > 0
}

export function getFrameDiagnosticsLogContext(result: NormalizedFramesResult) {
  const { diagnostics, frames } = result
  return {
    droppedFrameCount: diagnostics.droppedCount,
    frameCount: diagnostics.frameCount,
    invalidFrameReasons: diagnostics.invalidFrameReasons,
    normalizedFrameCount: diagnostics.normalizedFrameCount,
    normalizedPayloadBytes: JSON.stringify(frames).length,
  }
}

export function reportMeditationNodeWeightsCacheError(args: {
  diagnostics?: Record<string, unknown>
  error: unknown
  meditationId: number | string
  payload: Payload
  reason: string
  req?: PayloadRequest
}) {
  const { diagnostics, error, meditationId, payload, reason, req } = args
  const logger = req?.payload.logger ?? payload.logger
  const issueContext = {
    issue: '390',
    meditationId,
    reason,
    ...diagnostics,
  }

  capture({
    error,
    message: 'Failed to update meditation node weights cache',
    extra: issueContext,
    tags: { issue: '390', collection: 'meditations', operation: reason },
    logger,
  })
}

/**
 * Persist the derived `subtleSystemNodeWeights` cache and its `primaryNode` via the
 * DB adapter, for the one writer with no save to ride: the Frames cascade. A
 * meditation's own save carries it in `beforeChange` (`cacheMeditationNodeWeights`).
 *
 * `payload.update` is bypassed because it stamps `updatedAt` — making every
 * cascaded meditation look edited — and re-enters this collection's hook chain.
 * Its `unpublishAllLocales: true` route, taken for Events in sydevs/SahajCloud#835,
 * skips validation but keeps both costs. The write is best-effort and never
 * throws: a cache-write error must never 500 the user-facing publish (#390).
 */
export async function persistMeditationNodeWeightsCache(args: {
  diagnostics?: Record<string, unknown>
  locale?: string | null
  meditationId: number | string
  payload: Payload
  reason: string
  req?: PayloadRequest
  cache: MeditationNodeCache
}): Promise<boolean> {
  const { cache, diagnostics, locale, meditationId, payload, reason, req } = args

  try {
    // ⚠ Writes the main row alone; never add a version-row write here. Meditations
    // is drafts-enabled, so the `latest: true` row keeps the pre-cascade value that
    // the next `payload.update` starts from (`getLatestCollectionVersion`). #843 is
    // closed instead by `cacheMeditationNodeWeights` recomputing on each publish.
    await payload.db.updateOne({
      collection: 'meditations',
      id: meditationId,
      data: cache,
      locale: locale ?? undefined,
      req,
      returning: false,
    })
    return true
  } catch (error) {
    reportMeditationNodeWeightsCacheError({
      diagnostics,
      error,
      meditationId,
      payload,
      reason,
      req,
    })

    return false
  }
}
