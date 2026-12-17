import type { PayloadLogger, PopulateType } from 'payload'

import { resolveThumbnailUrl } from '@/lib/utilities/thumbnailUrl'
import type { Lecture, LectureMetadata, LecturesSelect, UserChoice } from '@/payload-types'

/**
 * One user-choice row in {@link LecturePlayerData}, derived from the generated
 * interface. `Required` restores what `Pick` alone would relax: `UserChoice`
 * declares `title?`, while the OpenAPI schema marks it `required`, so the key
 * is always present and only its value is nullable.
 */
type FeedUserChoice = Required<Pick<UserChoice, 'id' | 'title'>>

/**
 * Bounded include-mode `select` covering exactly the fields the feed/player shaping path
 * reads — {@link shapeLecture} plus `selectAudienceFeed`'s `priority` partition. Pair it with
 * {@link LECTURE_FEED_POPULATE} on any internal `depth ≥ 2` lectures read that only builds
 * `LecturePlayerData`; `userChoices` is on this base because both endpoints return it (#526).
 *
 * It keeps the top-level `clips` join (a per-row subquery) from firing across the whole
 * candidate pool: an include-mode select strips the field before its afterRead runs (#541).
 * `fullLecture` is selected wholesale so a clip's parent populates at depth — `select` cannot
 * narrow a relationship's fields, so `Lectures.defaultPopulate: { clips: false }` bounds that.
 */
export const LECTURE_FEED_SELECT = {
  type: true,
  title: true,
  metadata: true,
  startTime: true,
  stopTime: true,
  thumbnail: true,
  subtitles: true,
  priority: true,
  fullLecture: true,
  userChoices: true,
} satisfies LecturesSelect<true>

/**
 * Bounds what a populated `userChoices` row carries, for any read that pairs it
 * with {@link LECTURE_FEED_SELECT}.
 *
 * **Not the #541 N+1, and profiling it as one will find nothing.** Population batches through
 * `req.payloadDataLoader`, so the cost scales with the distinct user choices, not the pool.
 * What this bound saves is width: unbounded, each row runs `user-choices`' `children` and
 * `lectures` joins and drags in the upload columns, the virtual URL field and four localized
 * relationships. `id` survives it, so the ranking loop can still compare `uc.id`; the
 * localized `title` is what makes `shapeLecture` locale-correct with no explicit `locale`.
 */
export const LECTURE_FEED_POPULATE = {
  'user-choices': { title: true },
} satisfies PopulateType

/**
 * Flat, playback-ready shape for a lecture returned from /api/lectures/for-audience
 * and /api/meditations/:id/related-lectures.
 *
 * Every record carries the same shape — no excerpt-vs-full branching at the response layer.
 * `startTime`/`stopTime` are a playback window, defaulted from the source `metadata.duration`,
 * which for a clip is the parent lecture's (clips have `metadata: null`). `fullLectureId` is
 * informational. `userChoices` carries this lecture's own membership, so a consumer that
 * SSR-loads the feed once can render filter pills and match each card client-side (#526).
 * `title` is nullable because it is localized and hook-populated.
 */
export type LecturePlayerData = {
  id: number
  title: string | null | undefined
  hlsUrl: string
  thumbnailUrl: string | null
  subtitles: Record<string, string>
  startTime: number
  stopTime: number | null
  duration: number | null
  fullLectureId: number | null
  userChoices: FeedUserChoice[]
}

/**
 * Merge per-locale subtitle overrides on top of the lecture's NV-sourced
 * subtitle map. The base map is the baseline; each non-empty override row
 * replaces the URL for one locale.
 */
export function mergeSubtitles(
  baseMap: Record<string, string> | null | undefined,
  overrides: Lecture['subtitles'] | null | undefined,
): Record<string, string> {
  const merged: Record<string, string> = { ...(baseMap ?? {}) }
  if (!Array.isArray(overrides)) return merged
  for (const row of overrides) {
    if (row?.locale && row?.url) {
      merged[row.locale] = row.url
    }
  }
  return merged
}

/**
 * Normalize the two shapes a `hasMany` relationship comes back as: an id at
 * depth 0, a document at depth ≥ 1. {@link LECTURE_FEED_POPULATE} already
 * narrows the document to `{ id, title }`, so there is nothing to pick here.
 *
 * An id keeps `title: null` rather than being dropped, so a caller reading
 * below depth 1 still sees the membership. Dropping it would report the
 * lecture as belonging to no user-choice, which reads as data.
 */
export function shapeUserChoices(userChoices: Lecture['userChoices']): FeedUserChoice[] {
  if (!Array.isArray(userChoices)) return []
  return userChoices.map((choice) =>
    typeof choice === 'number'
      ? { id: choice, title: null }
      : { id: choice.id, title: choice.title ?? null },
  )
}

/**
 * Resolve the `fullLectureId` for a clip, gated on audience eligibility.
 *
 * `null` for a parent whose audiences do not intersect `eligibleAudienceIds`, so the
 * response cannot leak that a restricted parent exists. `eligibleAudienceIds: null` is
 * no gating at all.
 */
function resolveFullLectureId(
  parent: Lecture | null,
  eligibleAudienceIds: number[] | null,
): number | null {
  if (!parent) return null
  if (eligibleAudienceIds === null) return parent.id
  const parentAudienceIds = ((parent.audiences ?? []) as Array<number | { id: number }>).map((a) =>
    typeof a === 'number' ? a : a.id,
  )
  return eligibleAudienceIds.some((id) => parentAudienceIds.includes(id)) ? parent.id : null
}

/**
 * Shape a Lecture record into a `LecturePlayerData` for the audience-facing endpoints.
 * For a clip, NV `metadata` comes from the parent lecture, which owns the canonical NV
 * data (a clip has `metadata: null` after #338); per-clip `thumbnail` and `subtitles`
 * overrides still win and merge.
 *
 * `null` when no usable `metadata.hlsUrl` is available, which the endpoint filters out.
 * Requires `depth ≥ 2` on the lecture query, or a clip's `fullLecture` is a numeric id.
 *
 * @param eligibleAudienceIds - gates `fullLectureId` on parent-audience intersection
 *   (#341); `null` for no gating.
 */
export function shapeLecture(
  lecture: Lecture,
  logger?: Pick<PayloadLogger, 'warn'>,
  eligibleAudienceIds: number[] | null = null,
): LecturePlayerData | null {
  const isClip = lecture.type === 'clip'
  const parent =
    isClip && lecture.fullLecture && typeof lecture.fullLecture === 'object'
      ? (lecture.fullLecture as Lecture)
      : null
  const metadataSource = isClip ? parent : lecture
  const metadata = (metadataSource?.metadata ?? null) as LectureMetadata | null

  if (!metadata?.hlsUrl) {
    logger?.warn({
      msg: 'Lecture missing metadata.hlsUrl — skipping',
      lectureId: lecture.id,
      isClip,
      parentId: parent?.id,
    })
    return null
  }

  const startTime = typeof lecture.startTime === 'number' ? lecture.startTime : 0
  const stopTime =
    typeof lecture.stopTime === 'number' ? lecture.stopTime : (metadata.duration ?? null)
  const duration = stopTime !== null ? stopTime - startTime : null

  return {
    id: lecture.id,
    title: lecture.title,
    hlsUrl: metadata.hlsUrl,
    thumbnailUrl: resolveThumbnailUrl({
      override: lecture.thumbnail,
      fallback: metadata.thumbnailUrl,
    }),
    subtitles: mergeSubtitles(metadata.subtitles, lecture.subtitles),
    startTime,
    stopTime,
    duration,
    fullLectureId: isClip ? resolveFullLectureId(parent, eligibleAudienceIds) : null,
    // The clip's own memberships, never the parent's. A clip is assigned to a
    // user-choice independently, and inheriting the parent's would report a
    // membership an editor never set.
    userChoices: shapeUserChoices(lecture.userChoices),
  }
}
