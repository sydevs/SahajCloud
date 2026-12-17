import type { EventFeature, GeoJsonPoint } from './responseTypes'
import type { Endpoint, PopulateType, SelectType, Sort, Where } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { INVALID_TEXT_REPRESENTATION, mapPostgresCastError } from '@/lib/databaseErrors'
import { readFailureResponse, requireActiveClient } from '@/lib/endpoints'
import { drawnOnMapWhere } from '@/lib/events/mapVisibility'
import { LOCALE_CODES } from '@/lib/locales'
import { CLIENT_READ_PARAMETERS, LIST_PARAMETERS } from '@/lib/openapi/clientReadParametersDocs'
import { CLIENT_FORBIDDEN, errorResponseDoc, refResponse } from '@/lib/openapi/operations'
import type { Event } from '@/payload-types'
import { publicReadCacheHeaders } from '@/plugins/cache'

import { andWhere } from '../lifecycle/finished'

/** Build a `[lon, lat]` Point from an event's address, or `null` when coordinates are absent. */
function pointGeometry(doc: Event): GeoJsonPoint | null {
  const lat = doc.address?.latitude
  const lng = doc.address?.longitude
  return typeof lat === 'number' && typeof lng === 'number'
    ? { type: 'Point', coordinates: [lng, lat] }
    : null
}

/** qs parses everything as strings; coerce the numeric find params (undefined when absent/invalid). */
const toNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (!Number.isNaN(parsed)) return parsed
  }
  return undefined
}

/**
 * Coerce `limit` / `page`. Unlike {@link toNumber}, a value that is **present** but
 * uncoercible is forwarded as it arrived rather than dropped, so the client gate refuses
 * it 400 as on `GET /api/events` (#889); dropping it answered 200 at payload's default of
 * 10. The cast is safe because only a published client reaches this handler.
 */
const toBoundedNumber = (value: unknown): number | undefined => {
  const parsed = toNumber(value)
  if (parsed !== undefined || value == null) return parsed
  return value as number
}

const toBoolean = (value: unknown): boolean | undefined => {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return undefined
}

const openapi = {
  tags: ['Events'],
  summary: 'Retrieve events as GeoJSON',
  description:
    'Use this to plot classes on a map. Returns published events as a GeoJSON ' +
    'FeatureCollection and takes the same query parameters and rules as `GET ' +
    '/api/events`. Select `address.latitude` and `address.longitude` to get a `Point` ' +
    'geometry; events without them have `geometry: null`. Finished events, drafts and ' +
    'events with no region are always excluded. `GET /api/events` hides finished events ' +
    'too, unless its `where` names `schedule.lastDate`.',
  operationId: 'eventsGeoJson',
  parameters: [
    // The standard client read params, forwarded straight into the events read, so the same
    // `select`/`populate` rules apply.
    ...LIST_PARAMETERS.filter((name) => name !== 'locale').map(
      (name) => CLIENT_READ_PARAMETERS[name],
    ),
    {
      name: 'where',
      in: 'query',
      required: false,
      description: 'Payload `where` filter, e.g. `where[eventType][equals]=offline`.',
      schema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'sort',
      in: 'query',
      required: false,
      description: 'Field to sort by; prefix `-` for descending, e.g. `-createdAt`.',
      schema: { type: 'string' },
    },
    {
      name: 'locale',
      in: 'query',
      required: false,
      // `all` is deliberately absent: a map draws one language, and every
      // locale of the address is on `GET /api/events` for a consumer that
      // wants them (`clientReadParametersDocs.ts`).
      description:
        'Locale for localized fields: the street and town of each class. ' +
        '`webUrl` follows it too, onto the owning service’s page in that language.',
      schema: { type: 'string', enum: LOCALE_CODES },
    },
  ],
  responses: {
    '200': refResponse('EventFeatureCollection', 'A GeoJSON FeatureCollection of events.'),
    '400': errorResponseDoc('`select` missing, or `populate` missing at `depth > 1`.'),
    '403': errorResponseDoc(CLIENT_FORBIDDEN),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/events/geojson
 *
 * A thin GeoJSON wrapper over a standard published-events read. The client `req` is
 * forwarded *unwrapped* (no `asTrustedReq`), so `validateClientQueryParamsHook` runs
 * exactly as it does for `GET /api/events` — `select` required, `populate` required at
 * effective `depth > 1` — and usage tracking fires identically. Drafts, region-less and
 * finished events are excluded for every caller, a live-preview request included; a
 * finished event stays published, so `GET /api/events/{id}` still resolves it (#603).
 *
 * Response: `EventFeatureCollection` (see ./responseTypes).
 */
export const eventsGeoJson: Endpoint = {
  path: '/geojson',
  method: 'get',
  custom: { openapi },
  handler: async (req) => {
    const denied = requireActiveClient(req)
    if (denied) return denied

    const query = req.query as Record<string, unknown>

    try {
      const { docs, ...page } = await req.payload.find({
        collection: 'events',
        // `drawnOnMapWhere` (`@/lib/events/mapVisibility`) ANDs published, placed in a
        // region and not finished onto the caller's `where`; the Clients preview panel
        // reads the same clause. An event is finished once `schedule.lastDate`, the end of
        // its final occurrence's *local* day, passes; `inactive` and a NULL one never do.
        where: andWhere(query.where as Where | undefined, drawnOnMapWhere(new Date())),
        select: query.select as SelectType | undefined,
        populate: query.populate as PopulateType | undefined,
        depth: toNumber(query.depth),
        limit: toBoundedNumber(query.limit),
        page: toBoundedNumber(query.page),
        sort: query.sort as Sort | undefined,
        pagination: toBoolean(query.pagination),
        // Published-only and project visibility. Finished events have no opt-out here:
        // the clause is part of the read, so `totalDocs` and pagination match the rows
        // returned. `GET /api/events` with an explicit `where` on `schedule.lastDate` is
        // the opt-out (`excludeFinishedEvents`).
        overrideAccess: false,
        req,
      })

      // `geometry` is a Point at `[address.longitude, address.latitude]`, so a caller
      // wanting geometry must `select` both; without them (an online class, or simply
      // unselected) it is null and the feature is still returned. `properties` is the
      // selected document verbatim — AtlasReact maps the internal field names client-side.
      const features: EventFeature[] = docs.map((doc) => ({
        type: 'Feature',
        id: doc.id,
        geometry: pointGeometry(doc),
        properties: doc as unknown as Record<string, unknown>,
      }))

      return Response.json(
        { type: 'FeatureCollection', features, ...page },
        {
          headers: publicReadCacheHeaders(req, ['events', 'regions']),
        },
      )
    } catch (error) {
      // `where[eventType][equals]=bogus` raises SQLSTATE 22P02 on a forwarded `where`, and
      // the root `afterError` mapping (`@/plugins/databaseErrors`) fires from `routeError`,
      // which a handler catching its own errors never reaches (sydevs/SahajCloud#670).
      // ⚠ Asked before the APIError arm below: a cast failure is no `APIError`.
      const mapped = mapPostgresCastError(error)
      if (mapped) {
        req.payload.logger.warn({
          msg: 'eventsGeoJson: rejected a request Postgres could not cast',
          clientId: req.user?.id,
          detail: mapped.message,
          sqlstate: INVALID_TEXT_REPRESENTATION,
        })
        return Response.json(
          { errors: [{ code: INVALID_TEXT_REPRESENTATION, message: mapped.message }] },
          { status: mapped.status },
        )
      }
      // The query gates throw `APIError`, which keeps its own status and message;
      // anything else is this handler's own 500, reported here because nothing
      // else sees a 5xx it returns.
      return readFailureResponse(req, error, 'Failed to build the GeoJSON feed.', {
        handler: 'events/geojson',
        msg: 'eventsGeoJson: read failed',
        clientId: req.user?.id,
      })
    }
  },
}
