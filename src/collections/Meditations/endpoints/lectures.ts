import type { Endpoint, Where } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

import { audiencesQueryParamSchema } from '@/lib/audiences/audiencesQueryParam'
import { commaSeparatedIntIds, parseQuery, requireActiveClient } from '@/lib/endpoints'
import { selectAudienceFeed } from '@/lib/lectures/audienceFeed'
import {
  LECTURE_FEED_POPULATE,
  LECTURE_FEED_SELECT,
  shapeLecture,
  type LecturePlayerData,
} from '@/lib/lectures/lectureShape'
import { requestLocale } from '@/lib/locales'
import { recomputeWeightsForMeditation } from '@/lib/meditations/nodeWeights'
import {
  audiencesIdsParam,
  CLIENT_FORBIDDEN,
  errorResponseDoc,
  idListParam,
  pathIdParam,
  QUERY_INVALID,
  queryParameters,
  relevanceDocsResponse,
} from '@/lib/openapi/operations'
import type {
  Lecture,
  LecturesSelect,
  Meditation,
  SubtleSystemNode,
  UserChoice,
} from '@/payload-types'
import { publicReadCacheHeaders } from '@/plugins/cache'
import { asTrustedReq } from '@/plugins/usage/hooks'

/**
 * Bounded select for the candidate pool: {@link LECTURE_FEED_SELECT} plus
 * `subtleSystemNodes`, the weight the ranking loop reads. Include-mode keeps
 * the `clips` join's afterRead off the whole pool, so the read stays flat (#541).
 * `userChoices` rides the feed shape (#526); bound it with {@link LECTURE_FEED_POPULATE}.
 */
const CANDIDATE_SELECT: LecturesSelect<true> = {
  ...LECTURE_FEED_SELECT,
  subtleSystemNodes: true,
}

/** Which selection strategy produced the `docs` in a related-lectures response. */
type RelatedLecturesSource = 'relevance' | 'audience-fallback'

type RelatedLecturesResponse = {
  docs: LecturePlayerData[]
  /**
   * `'relevance'` when `docs` are ranked by topical overlap with the meditation;
   * `'audience-fallback'` when relevance matched nothing and `docs` come from the
   * generic audience feed instead.
   */
  source: RelatedLecturesSource
  /**
   * Number of leading `docs` that are genuine relevance matches. Equals
   * `docs.length` when `source === 'relevance'`; `0` when `source ===
   * 'audience-fallback'`.
   */
  relevanceCount: number
}

const querySchema = z.object({
  audiences: audiencesQueryParamSchema,
  limit: z.coerce.number().int().min(1).max(100).describe('Maximum number of docs to return.'),
  userChoice: z.coerce.number().int().optional(),
  excludedLectureIds: commaSeparatedIntIds,
})

const openapi = {
  tags: ['Meditations'],
  summary: 'Retrieve related lectures',
  description:
    "Use this to suggest lectures after a meditation. Returns lectures for the user's " +
    'audiences, ranked by chakra overlap with the meditation, with lectures tagged ' +
    "`userChoice` first. Falls back to the user's lecture feed when nothing matches.",
  operationId: 'meditationLectures',
  parameters: [
    pathIdParam('id', 'Meditation ID.'),
    audiencesIdsParam,
    ...queryParameters(querySchema.pick({ limit: true })),
    {
      name: 'userChoice',
      in: 'query',
      required: false,
      description:
        'User Choice ID. Lectures with this tag come first, even with no chakra overlap.',
      schema: { type: 'integer' },
    },
    idListParam(
      'excludedLectureIds',
      'Comma-separated lecture IDs to exclude, e.g. ones already watched.',
    ),
  ],
  responses: {
    '200': relevanceDocsResponse(
      '#/components/schemas/LecturePlayerData',
      ['relevance', 'audience-fallback'],
      'Related lectures. `source` is `audience-fallback` when nothing matched; ' +
        '`relevanceCount` counts the leading ranked matches.',
    ),
    '400': errorResponseDoc(QUERY_INVALID),
    '403': errorResponseDoc(CLIENT_FORBIDDEN),
    '404': errorResponseDoc('Meditation not found.'),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/meditations/:id/related-lectures
 *
 * Lectures ranked by topical overlap with the meditation's cached
 * `subtleSystemNodeWeights`; a zero-weight lecture survives only on the
 * `userChoice` tag (#343). An empty result falls back to the audience feed,
 * relaxing the exclusions rather than leaving the player nothing. A cache miss
 * recomputes ad hoc and persists nothing, keeping the GET side-effect-free.
 *
 * Audience eligibility is NOT evaluated here: the client resolves it once at
 * `/api/audiences/for-user`, which keeps this cacheable at the edge (#340).
 */
export const meditationLectures: Endpoint = {
  path: '/:id/related-lectures',
  method: 'get',
  custom: { openapi },
  handler: async (req) => {
    const denied = requireActiveClient(req)
    if (denied) return denied

    const idParam = req.routeParams?.id as string | number | undefined
    if (idParam === undefined || idParam === null || idParam === '') {
      return Response.json({ errors: [{ message: 'Meditation ID required' }] }, { status: 400 })
    }

    const parsed = parseQuery(req, querySchema)
    if (!parsed.ok) return parsed.response

    const { audiences: audienceIds, limit, userChoice, excludedLectureIds } = parsed.data
    let meditation: Meditation | null = null
    try {
      meditation = (await req.payload.findByID({
        collection: 'meditations',
        id: idParam,
        depth: 0,
        req: asTrustedReq(req),
      })) as Meditation
    } catch (err) {
      req.payload.logger.error({
        msg: 'meditationLectures: findByID threw — treating as not found',
        meditationId: idParam,
        error: err instanceof Error ? err.message : String(err),
      })
      meditation = null
    }
    if (!meditation) {
      return Response.json({ errors: [{ message: 'Meditation not found' }] }, { status: 404 })
    }

    // Cached weights are populated by the migration backfill and kept fresh by
    // the Meditations/Frames afterChange hooks. Falling through to an ad-hoc
    // compute covers any unbackfilled row without mutating state from a GET.
    const cachedWeights = meditation.subtleSystemNodeWeights as
      Record<string, number> | null | undefined
    const weights =
      cachedWeights ??
      (await recomputeWeightsForMeditation(req.payload, meditation, asTrustedReq(req)))

    const lectureWhere: Where = {
      audiences: { in: audienceIds },
    }
    if (excludedLectureIds.length > 0) {
      lectureWhere.id = { not_in: excludedLectureIds }
    }
    if (typeof userChoice === 'number') {
      const positiveNodeSlugs = Object.keys(weights).filter((slug) => (weights[slug] ?? 0) > 0)

      if (positiveNodeSlugs.length > 0) {
        const { docs: positiveNodes } = await req.payload.find({
          collection: 'subtle-system-nodes',
          where: { slug: { in: positiveNodeSlugs } },
          limit: 0,
          pagination: false,
          req: asTrustedReq(req),
        })
        const positiveNodeIds = positiveNodes.map((n) => n.id)
        lectureWhere.or = [
          { userChoices: { in: [userChoice] } },
          { subtleSystemNodes: { in: positiveNodeIds } },
        ]
      } else {
        // No positive-weight nodes — only userChoice-tagged lectures qualify.
        lectureWhere.userChoices = { in: [userChoice] }
      }
    }

    const { docs: lectureDocs } = await req.payload.find({
      collection: 'lectures',
      where: lectureWhere,
      limit: 0,
      // depth: 2 so a clip's `fullLecture` is populated as a Lecture object
      // — clips have `metadata: null` and source it from their parent.
      depth: 2,
      pagination: false,
      select: CANDIDATE_SELECT,
      populate: LECTURE_FEED_POPULATE,
      locale: requestLocale(req),
      req: asTrustedReq(req),
    })

    const eligibleLectures = lectureDocs as Lecture[]

    type WeightedLecture = { lecture: Lecture; weight: number; hasUserChoice: boolean }
    const weighted: WeightedLecture[] = []

    for (const lecture of eligibleLectures) {
      const nodes = (lecture.subtleSystemNodes ?? []) as Array<number | SubtleSystemNode>
      let weight = 0
      for (const node of nodes) {
        if (node && typeof node === 'object' && typeof node.slug === 'string') {
          weight += weights[node.slug] ?? 0
        }
      }
      const hasUserChoice =
        typeof userChoice === 'number' &&
        ((lecture.userChoices ?? []) as Array<number | UserChoice>).some(
          (uc) => (typeof uc === 'number' ? uc : uc.id) === userChoice,
        )
      // Keep userChoice-tagged lectures even at zero weight (#343); drop all
      // other zero-weight lectures (no relevance signal).
      if (!hasUserChoice && weight <= 0) continue
      weighted.push({ lecture, weight, hasUserChoice })
    }

    // Group 1: userChoice-tagged lectures (weight DESC, id ASC).
    // Group 2: remaining positive-weight lectures (weight DESC, id ASC).
    weighted.sort((a, b) => {
      if (a.hasUserChoice !== b.hasUserChoice) return a.hasUserChoice ? -1 : 1
      if (b.weight !== a.weight) return b.weight - a.weight
      return a.lecture.id - b.lecture.id
    })

    const sliced = weighted.slice(0, limit)

    const shaped: LecturePlayerData[] = sliced
      .map(({ lecture }): LecturePlayerData | null =>
        shapeLecture(lecture, req.payload.logger, audienceIds),
      )
      .filter((item): item is LecturePlayerData => item !== null)

    if (shaped.length > 0) {
      return Response.json(
        {
          docs: shaped,
          source: 'relevance',
          relevanceCount: shaped.length,
        } satisfies RelatedLecturesResponse,
        {
          headers: publicReadCacheHeaders(req, ['lectures', 'meditations', 'user-choices']),
        },
      )
    }

    // No relevance matches → the generic audience feed, same selection as
    // GET /api/lectures/for-audience. Exclusions still apply; if they would empty
    // the fallback pool too, relax them so the player always has something to
    // play. Supersedes the #349 redirect.
    const buildFeed = (pool: Lecture[]): LecturePlayerData[] =>
      selectAudienceFeed({
        lectures: pool,
        limit,
        eligibleAudienceIds: audienceIds,
        logger: req.payload.logger,
      })

    const fetchAudiencePool = async (applyExclusions: boolean): Promise<Lecture[]> => {
      // Without `userChoice`, the relevance query above already fetched exactly
      // this pool, so reuse it instead of issuing an identical second query —
      // the common production path, where relevance is almost always empty. With
      // `userChoice` its `.or` clause broadened it, so the full pool is refetched.
      if (applyExclusions && typeof userChoice !== 'number') {
        return eligibleLectures
      }
      const fallbackWhere: Where = { audiences: { in: audienceIds } }
      if (applyExclusions && excludedLectureIds.length > 0) {
        fallbackWhere.id = { not_in: excludedLectureIds }
      }
      const { docs: fallbackDocs } = await req.payload.find({
        collection: 'lectures',
        where: fallbackWhere,
        limit: 0,
        depth: 2,
        pagination: false,
        select: CANDIDATE_SELECT,
        populate: LECTURE_FEED_POPULATE,
        locale: requestLocale(req),
        req: asTrustedReq(req),
      })
      return fallbackDocs as Lecture[]
    }

    const withExclusions = buildFeed(await fetchAudiencePool(true))
    const docs =
      withExclusions.length === 0 && excludedLectureIds.length > 0
        ? buildFeed(await fetchAudiencePool(false))
        : withExclusions

    return Response.json(
      { docs, source: 'audience-fallback', relevanceCount: 0 } satisfies RelatedLecturesResponse,
      {
        headers: publicReadCacheHeaders(req, ['lectures', 'meditations', 'user-choices']),
      },
    )
  },
}
