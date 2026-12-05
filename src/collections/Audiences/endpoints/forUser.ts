import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

import { resolveAudienceIds } from '@/lib/audiences/resolve'
import { parseQuery, requireActiveClient } from '@/lib/endpoints'
import { errorResponseDoc } from '@/lib/openapi/operations'
import { publicReadCacheHeaders } from '@/plugins/cache'
import { asTrustedReq } from '@/plugins/usage/hooks'

const querySchema = z.object({
  // Progress params (all required; pass 0 as a neutral sentinel)
  pathProgress: z.coerce.number(),
  meditationsPerWeek: z.coerce.number(),
  totalMeditationsViewed: z.coerce.number(),
  totalLecturesViewed: z.coerce.number(),
  // Context params (always required)
  country: z.string().length(2),
})

/**
 * Query parameters for `GET /api/audiences/for-user`.
 * All five params are required — four progress params + country.
 */
const audienceQueryParameters: NonNullable<CustomEndpointDocumentation['parameters']> = [
  {
    name: 'pathProgress',
    in: 'query',
    required: true,
    description: 'Index of the current Path step the user has reached (0 = not started).',
    schema: { type: 'integer', minimum: 0 },
  },
  {
    name: 'meditationsPerWeek',
    in: 'query',
    required: true,
    description: 'Meditation sessions the user has completed in the past seven days.',
    schema: { type: 'integer', minimum: 0 },
  },
  {
    name: 'totalMeditationsViewed',
    in: 'query',
    required: true,
    description: 'Lifetime count of distinct meditations the user has opened.',
    schema: { type: 'integer', minimum: 0 },
  },
  {
    name: 'totalLecturesViewed',
    in: 'query',
    required: true,
    description: 'Lifetime count of distinct lectures the user has played.',
    schema: { type: 'integer', minimum: 0 },
  },
  {
    name: 'country',
    in: 'query',
    required: true,
    description: 'ISO 3166-1 alpha-2 country code of the user (e.g. `US`, `GB`).',
    schema: { type: 'string', minLength: 2, maxLength: 2 },
  },
]

const openapi = {
  tags: ['Audiences'],
  summary: 'Resolve eligible audience IDs for a user',
  description:
    'Resolves the Audiences a user qualifies for based on progress data ' +
    '(path step, meditation/lecture counts) and context (country, timezone). ' +
    'All six query params are required. Returns the combined IDs of matching ' +
    'progress and context audiences. ' +
    'Progress audiences are evaluated via a SQL WHERE query. ' +
    'Context audiences (country gate) are fetched and JS-filtered. ' +
    'Mobile clients call this once per state change and pass the result ' +
    'as `audiences` to the `/for-audience` data endpoints, keeping those ' +
    'endpoints edge-cacheable. ' +
    'IDs are returned sorted ascending for byte-stable responses. ' +
    'Sets `Cache-Control: public, max-age=300, s-maxage=300`.',
  operationId: 'audiencesForUser',
  parameters: [...audienceQueryParameters],
  responses: {
    '200': {
      description: 'List of eligible audience IDs.',
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/AudienceIdList' },
        },
      },
    },
    '400': errorResponseDoc('Query param validation failed.'),
    '403': errorResponseDoc('Caller is not an active API client.'),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/audiences/for-user
 *
 * Resolves the set of Audiences a user qualifies for given their current
 * progress data and context (country). Returns matching audience IDs.
 *
 * Single query: progress-range WHERE clause applied to all audiences
 * (unset bounds always pass). Country gate applied in JS post-query
 * (empty list passes). All five query params (four progress + country) are required.
 *
 * Clients call this once per state change and pass the result to the
 * `/for-audience` data endpoints, which skip rule eval and are more cacheable.
 */
export const audiencesForUser: Endpoint = {
  path: '/for-user',
  method: 'get',
  custom: { openapi },
  handler: async (req) => {
    const denied = requireActiveClient(req)
    if (denied) return denied

    const parsed = parseQuery(req, querySchema)
    if (!parsed.ok) return parsed.response

    const audienceIds = await resolveAudienceIds(req.payload, parsed.data, asTrustedReq(req))

    return Response.json(
      { audiences: audienceIds },
      {
        headers: publicReadCacheHeaders(req, ['audiences']),
      },
    )
  },
}
