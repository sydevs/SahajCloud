import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

import { audiencesQueryParamSchema } from '@/lib/audiences/audiencesQueryParam'
import { parseQuery, requireActiveClient } from '@/lib/endpoints'
import { selectAudienceFeed } from '@/lib/lectures/audienceFeed'
import { LECTURE_FEED_POPULATE, LECTURE_FEED_SELECT } from '@/lib/lectures/lectureShape'
import { localeForRead } from '@/lib/locales'
import {
  audiencesIdsParam,
  CLIENT_FORBIDDEN,
  docsResponse,
  errorResponseDoc,
  QUERY_INVALID,
  queryParameters,
} from '@/lib/openapi/operations'
import type { Lecture } from '@/payload-types'
import { publicReadCacheHeaders } from '@/plugins/cache'
import { asTrustedReq } from '@/plugins/usage/hooks'

const querySchema = z.object({
  audiences: audiencesQueryParamSchema,
  limit: z.coerce.number().int().min(1).max(100).describe('Maximum number of docs to return.'),
})

const openapi = {
  tags: ['Lectures'],
  summary: 'Retrieve lectures for audiences',
  description:
    "Use this to fill the app's lecture feed for a user. Returns lectures for any of " +
    'their audiences as player-ready records, higher `priority` first and the rest in ' +
    'random order.',
  operationId: 'lecturesForAudience',
  parameters: [audiencesIdsParam, ...queryParameters(querySchema.pick({ limit: true }))],
  responses: {
    '200': docsResponse('#/components/schemas/LecturePlayerData', 'Lectures for the audiences.'),
    '400': errorResponseDoc(QUERY_INVALID),
    '403': errorResponseDoc(CLIENT_FORBIDDEN),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/lectures/for-audience
 *
 * A feed of lectures whose `audiences` overlap the supplied ID list; one with no
 * `audiences` is always excluded. `priority > 0` pins a lecture ahead of the
 * uniform-random pool, by priority descending with ties randomised.
 *
 * Audience eligibility is **not** evaluated here: a client calls
 * `/api/audiences/for-user` once and passes the result back as `audiences`.
 * Splitting the rule eval out keeps this endpoint cacheable at Cloudflare's edge
 * (#340).
 */
export const lecturesForAudience: Endpoint = {
  path: '/for-audience',
  method: 'get',
  custom: { openapi },
  handler: async (req) => {
    const denied = requireActiveClient(req)
    if (denied) return denied

    const parsed = parseQuery(req, querySchema)
    if (!parsed.ok) return parsed.response

    const { audiences: audienceIds, limit } = parsed.data
    const { docs: lectureDocs } = await req.payload.find({
      collection: 'lectures',
      where: { audiences: { in: audienceIds } },
      // Fetch all eligible candidates so shuffles sample uniformly across
      // the entire pool, not just the first N rows by DB order.
      limit: 0,
      // depth: 2 so a clip's `fullLecture` is populated as a Lecture object
      // — clips have `metadata: null` and source it from their parent.
      depth: 2,
      pagination: false,
      // Bounded to the feed-shape fields so the `clips` join afterRead never
      // fires across the pool (#541).
      select: LECTURE_FEED_SELECT,
      // Keeps a populated `userChoices` row to its localized title, instead of
      // every field of an upload collection's document (#526).
      populate: LECTURE_FEED_POPULATE,
      locale: localeForRead(req),
      req: asTrustedReq(req),
    })

    const docs = selectAudienceFeed({
      lectures: lectureDocs as Lecture[],
      limit,
      eligibleAudienceIds: audienceIds,
      logger: req.payload.logger,
    })

    return Response.json(
      { docs },
      {
        headers: publicReadCacheHeaders(req, ['lectures', 'audiences', 'user-choices']),
      },
    )
  },
}
