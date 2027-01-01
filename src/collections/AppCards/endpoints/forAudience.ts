import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

import { audiencesQueryParamSchema } from '@/lib/audiences/audiencesQueryParam'
import { parseQuery, requireActiveClient } from '@/lib/endpoints'
import { localeForRead } from '@/lib/locales'
import {
  audiencesIdsParam,
  CLIENT_FORBIDDEN,
  docsResponse,
  errorResponseDoc,
  QUERY_INVALID,
  queryParameters,
} from '@/lib/openapi/operations'
import { weightedSample } from '@/lib/utilities/weightedSample'
import type { AppCard, AppCardsSelect } from '@/payload-types'
import { publicReadCacheHeaders } from '@/plugins/cache'
import { asTrustedReq } from '@/plugins/usage/hooks'

/**
 * Bounded select for app-card candidates: every field but the expensive virtual
 * ones, such as `viewSchedule`, which fire per row (#560). Destination
 * relationships populate at depth 1, where their own `defaultPopulate` gates the
 * expensive fields (see Pages.defaultPopulate).
 */
const APP_CARD_SELECT: AppCardsSelect<true> = {
  label: true,
  type: true,
  targetSections: true,
  weight: true,
  timings: true,
  audiences: true,
  conditions: true,
  // View configuration tabs: all non-virtual fields
  default: {
    header: true,
    title: true,
    subtitle: true,
    buttonText: true,
    buttonIcon: true,
    destination: true,
    page: true,
    lecture: true,
    album: true,
    meditation: true,
    url: true,
    image: true,
    aspectRatio: true,
    textColor: true,
    alignment: true,
  },
  startingSoon: {
    enabled: true,
    threshold: true,
    header: true,
    title: true,
    subtitle: true,
    buttonText: true,
    buttonIcon: true,
    destination: true,
    page: true,
    lecture: true,
    album: true,
    meditation: true,
    url: true,
    image: true,
    aspectRatio: true,
    textColor: true,
    alignment: true,
  },
  liveNow: {
    enabled: true,
    threshold: true,
    header: true,
    title: true,
    subtitle: true,
    buttonText: true,
    buttonIcon: true,
    destination: true,
    page: true,
    lecture: true,
    album: true,
    meditation: true,
    url: true,
    image: true,
    aspectRatio: true,
    textColor: true,
    alignment: true,
  },
} satisfies AppCardsSelect<true>

const querySchema = z.object({
  audiences: audiencesQueryParamSchema,
  targetSection: z
    .enum(['hero', 'highlights', 'lectures'])
    .describe('Section of the app where the card will be shown.'),
  limit: z.coerce.number().int().min(1).max(20).describe('Maximum number of docs to return.'),
})

const openapi = {
  tags: ['App Cards'],
  summary: 'Retrieve app cards for audiences',
  description:
    'Use this to choose which cards to show a user in one section of the app. Returns ' +
    'published cards for `targetSection` that match any of their audiences and all of ' +
    "each card's conditions, picked at random weighted by `weight`.",
  operationId: 'appCardsForAudience',
  parameters: [audiencesIdsParam, ...queryParameters(querySchema.omit({ audiences: true }))],
  responses: {
    '200': docsResponse('#/components/schemas/AppCard', 'App cards for the audiences.'),
    '400': errorResponseDoc(QUERY_INVALID),
    '403': errorResponseDoc(CLIENT_FORBIDDEN),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/app-cards/for-audience
 *
 * Published AppCards for a `targetSection`, randomized, kept where `audiences`
 * overlaps the supplied ID list (OR) and `conditions` is a subset of it (AND).
 *
 * Audience eligibility is **not** evaluated here: a client resolves its IDs once
 * at `/api/audiences/for-user` and passes them back, which keeps this endpoint
 * cacheable behind Cloudflare's edge (#340, #345).
 *
 * TODO: a `countdown: true` card is returned whether or not its schedule is
 * active.
 */
export const appCardsForAudience: Endpoint = {
  path: '/for-audience',
  method: 'get',
  custom: { openapi },
  handler: async (req) => {
    const denied = requireActiveClient(req)
    if (denied) return denied

    const parsed = parseQuery(req, querySchema)
    if (!parsed.ok) return parsed.response

    const { audiences: audienceIds, targetSection, limit } = parsed.data
    const { docs } = await req.payload.find({
      collection: 'app-cards',
      where: {
        _status: { equals: 'published' },
        audiences: { in: audienceIds },
      },
      // Safety cap. Assumes published cards stay well below this; if it ever
      // approaches 200, introduce server-side filtering or pagination instead
      // of bumping the limit (a larger set biases the sample when truncated).
      limit: 200,
      depth: 1,
      pagination: false,
      // Bounded to non-virtual fields so expensive per-row afterReads never
      // fire across the pool. Destination relationships populate but their
      // expensive fields are gated by defaultPopulate on target collections (#560).
      select: APP_CARD_SELECT,
      locale: localeForRead(req),
      req: asTrustedReq(req),
    })

    const audienceIdSet = new Set(audienceIds)
    const eligible = (docs as AppCard[]).filter((card) => {
      if (!card.targetSections?.includes(targetSection)) return false
      // Conditions gate: ALL conditions on the card must be in the supplied audienceIds
      // (AND semantics). Cards with no conditions pass automatically.
      const conditions = card.conditions as Array<number | { id: number }> | null | undefined
      if (conditions && conditions.length > 0) {
        const conditionIds = conditions.map((c) => (typeof c === 'number' ? c : c.id))
        if (!conditionIds.every((id) => audienceIdSet.has(id))) return false
      }
      return true
    })

    const selected = weightedSample(eligible, limit, (card) => card.weight ?? 3)

    return Response.json(
      { docs: selected },
      {
        headers: publicReadCacheHeaders(req, ['app-cards', 'audiences']),
      },
    )
  },
}
