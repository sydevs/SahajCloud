import type { PayloadLogger } from 'payload'

import { shapeLecture, type LecturePlayerData } from '@/lib/lectures/lectureShape'
import type { Lecture } from '@/payload-types'

/**
 * Order a pool of lectures into the audience-feed shape shared by
 * `/api/lectures/for-audience` and the empty-result fallback of
 * `/api/meditations/:id/related-lectures`. Pinned lectures (`priority > 0`) lead, shuffled
 * within a tie, as the `priority` field's admin description says; the rest is shuffled too.
 *
 * Requires `depth ≥ 2` on the source `payload.find`, or a clip's `fullLecture` is unpopulated.
 *
 * @param eligibleAudienceIds - gates a clip's `fullLectureId` on parent-audience
 *   intersection, through `shapeLecture` (#341).
 * @param random - Injectable RNG, so a test can fix the shuffle.
 */
export function selectAudienceFeed(args: {
  lectures: Lecture[]
  limit: number
  eligibleAudienceIds: number[] | null
  logger?: Pick<PayloadLogger, 'warn'>
  random?: () => number
}): LecturePlayerData[] {
  const { lectures, limit, eligibleAudienceIds, logger, random = Math.random } = args

  // Fisher-Yates in place using the injectable RNG.
  function shuffle<T>(arr: T[]): void {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
  }

  const pinnedRaw = lectures.filter((l) => (l.priority ?? 0) > 0)
  const normalRaw = lectures.filter((l) => (l.priority ?? 0) <= 0)

  // Pinned pool: shape, shuffle for tie-breaking, then stable-sort by priority
  // descending. Partition on raw docs so `priority` is accessible before shaping.
  const pinnedPairs = pinnedRaw
    .map((l) => ({
      priority: l.priority ?? 0,
      shaped: shapeLecture(l, logger, eligibleAudienceIds),
    }))
    .filter((p): p is { priority: number; shaped: LecturePlayerData } => p.shaped !== null)
  shuffle(pinnedPairs)
  pinnedPairs.sort((a, b) => b.priority - a.priority)
  const shapedPinned = pinnedPairs.map((p) => p.shaped)

  // Normal pool: uniform shuffle.
  const shapedNormal = normalRaw
    .map((l) => shapeLecture(l, logger, eligibleAudienceIds))
    .filter((item): item is LecturePlayerData => item !== null)
  shuffle(shapedNormal)

  return [...shapedPinned, ...shapedNormal].slice(0, limit)
}
