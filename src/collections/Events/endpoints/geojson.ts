import type { EventFeature, GeoJsonPoint } from './responseTypes'
import type { Endpoint, PopulateType, SelectType, Sort, Where } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { INVALID_TEXT_REPRESENTATION, mapPostgresCastError } from '@/lib/databaseErrors'
import { readFailureResponse, requireActiveClient } from '@/lib/endpoints'
import { drawnOnMapWhere } from '@/lib/events/mapVisibility'
import { LOCALES } from '@/lib/locales'
import {
  selectParameter,
  populateParameter,
  depthParameter,
  limitParameter,
  pageParameter,
} from '@/lib/openapi/clientReadParametersDocs'
import { errorResponseDoc } from '@/lib/openapi/operations'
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
 * Coerce `limit` / `page`. Unlike {@link toNumber}, a value that is **present**
 * but uncoercible is forwarded as it arrived instead of dropped, so the client
 * gate refuses it 400 exactly as it does on `GET /api/events` (#889). Dropping
 * it answered 200 at payload's default of 10, and this handler's whole contract
 * is that the gate runs here as it does there. The cast is what carries it:
 * the gate reads these as `unknown`, `payload.find` types them as numbers. Only
 * a published client reaches this handler, so the gate always runs and no raw
 * value can reach the driver.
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

/**
 * Query parameters for `GET /api/events/geojson` — the standard client read
 * params (forwarded straight into the events read, so the same `select`/
 * `populate` rules apply) plus `where` / `sort` / `locale`.
 */
const eventGeoJsonParameters: NonNullable<CustomEndpointDocumentation['parameters']> = [
  selectParameter,
  populateParameter,
  depthParameter,
  limitParameter,
  pageParameter,
  {
    name: 'where',
    in: 'query',
    required: false,
    description:
      'Standard Payload `where` filter in bracket notation, e.g. ' +
      '`where[eventType][equals]=offline`. Applied to the underlying events read.',
    schema: { type: 'object', additionalProperties: true },
  },
  {
    name: 'sort',
    in: 'query',
    required: false,
    description: 'Field to sort by; prefix with `-` for descending (e.g. `-createdAt`).',
    schema: { type: 'string' },
  },
  {
    name: 'locale',
    in: 'query',
    required: false,
    // `all` is deliberately absent: `events` has no localized field, so a
    // cross-locale read of this endpoint resolves to the same feature
    // collection. The `locale` parameter on the collection reads documents it
    // (`clientReadParametersDocs.ts`), which is where a consumer looks.
    description: 'Locale for localized fields. Defaults to the request locale.',
    schema: { type: 'string', enum: LOCALES.map((l) => l.code) },
  },
]

const openapi = {
  tags: ['Events'],
  summary: 'Events as a GeoJSON FeatureCollection',
  description:
    'A thin GeoJSON wrapper over a standard published-events read. Accepts the ' +
    'same query params as `GET /api/events` (`where`, `select`, `populate`, ' +
    '`depth`, `limit`, `page`, `sort`, `locale`) and enforces the same client ' +
    'rules: `select` is required (400 if missing) and `populate` is required ' +
    "when `depth > 1`. Each feature's `geometry` is a `Point` at " +
    '`[address.longitude, address.latitude]` — select those fields to populate ' +
    'it; events without coordinates (online events, or coords not selected) ' +
    'return `geometry: null` and are still included. `properties` is the ' +
    'selected/populated event document verbatim (internal field names). Payload ' +
    'pagination metadata is returned as foreign members alongside `features`. ' +
    'Sets `Cache-Control: public, max-age=300, s-maxage=300`.\n\n' +
    '**Finished events are excluded.** An event is finished once its schedule ' +
    'has fully run out — `schedule.lastDate`, the end of the final ' +
    "occurrence's *local* day, is in the past — so an event running today stays " +
    'in the feed until midnight in its own timezone. Events with no fixed end ' +
    '(an open-ended recurrence) and dormant `inactive` events are never ' +
    'finished. The filter is part of the underlying read, so `totalDocs` and ' +
    'pagination reflect the filtered set, and **your `where` cannot re-include ' +
    'finished events here**.\n\n' +
    '**Drafts and events with no `region` are excluded** the same way, for ' +
    'every caller: the feed serves published events only, each with a ' +
    '`region`, even to a live-preview request.\n\n' +
    '`GET /api/events` applies the same default, but there it *can* be ' +
    'overridden: a `where` that references `schedule.lastDate` (e.g. ' +
    '`where[schedule.lastDate][less_than]=2026-01-01T00:00:00Z`) opts out and ' +
    'returns past events. `GET /api/events/{id}` is never filtered — a finished ' +
    'event still resolves, with a working `webPath` / `webUrl`, so old links ' +
    'keep opening.',
  operationId: 'eventsGeoJson',
  parameters: eventGeoJsonParameters,
  responses: {
    '200': {
      description: 'A GeoJSON FeatureCollection of events.',
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/EventFeatureCollection' },
        },
      },
    },
    '400': errorResponseDoc('`select` missing, or `populate` missing at `depth > 1`.'),
    '403': errorResponseDoc('Caller is not an active API client.'),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/events/geojson
 *
 * A thin GeoJSON wrapper over a standard published-events read. It forwards the
 * caller's `where` / `select` / `populate` / `depth` / `sort` / pagination (and
 * `locale`, which rides along on `req`) straight into `payload.find('events')`
 * and returns a `FeatureCollection`. The client `req` is passed through
 * *unwrapped* (no `asTrustedReq`), so the usage plugin's
 * `validateClientQueryParamsHook` runs exactly as it does for `GET /api/events`:
 * `select` is required (400 if missing) and `populate` is required when effective
 * `depth > 1`. `overrideAccess: false` applies the published-only +
 * project-visibility filter, and usage tracking fires identically.
 *
 * **Finished events are always excluded.** `notFinishedWhere(now)` is ANDed onto
 * the caller's `where` on every request: an event is finished once
 * `schedule.lastDate` (end of its final occurrence's *local* day) is behind us,
 * so an event running today stays in the feed until midnight in its own
 * timezone. `inactive` events are dormant by design and never count as finished,
 * and a NULL `lastDate` (an open-ended recurrence, or a row predating the
 * backfill) stays visible.
 *
 * That clause and the two beside it — published, and placed in a region — are
 * `drawnOnMapWhere` (`@/lib/events/mapVisibility`), which the Clients preview
 * panel reads to decide whether a region has anything to draw.
 *
 * There is deliberately **no opt-out** here: because the filter is part of the
 * read rather than a post-read drop, `totalDocs` and pagination reflect the
 * filtered set — and a caller's own `where` cannot bring finished events back
 * into the map feed. A client that wants past events should query
 * `GET /api/events` with an explicit `where` on `schedule.lastDate`, which
 * *does* opt out (see the excludeFinishedEvents hook).
 *
 * Finished events stay **published**, so `GET /api/events/{id}` still resolves
 * one with a non-null `webPath` / `webUrl` — old Atlas links keep working, they
 * just stop appearing on the map (#603).
 *
 * **Drafts and region-less events are always excluded** too, the same way and
 * for every caller, a live-preview request included.
 *
 * Each feature's `geometry` is a Point at `[address.longitude, address.latitude]`;
 * callers that want geometry must `select` those fields (e.g.
 * `select[address][longitude]=true&select[address][latitude]=true`). Events
 * without coordinates (online events, or coords not selected) get
 * `geometry: null` and are still returned. `properties` is the
 * selected/populated event document verbatim — AtlasReact maps the internal
 * field names client-side. Selecting `webPath` / `webUrl` (the canonical Atlas
 * path/URL) additionally pulls in `region` / `_status`, which those computed
 * fields derive from and declare (`@/plugins/virtualFields`).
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
        where: andWhere(query.where as Where | undefined, drawnOnMapWhere(new Date())),
        select: query.select as SelectType | undefined,
        populate: query.populate as PopulateType | undefined,
        depth: toNumber(query.depth),
        limit: toBoundedNumber(query.limit),
        page: toBoundedNumber(query.page),
        sort: query.sort as Sort | undefined,
        pagination: toBoolean(query.pagination),
        overrideAccess: false,
        req,
      })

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
      // This handler forwards the client's `where` verbatim, and `eventType` is a
      // Postgres enum column the OpenAPI docs invite callers to filter on — so
      // `where[eventType][equals]=bogus` raises SQLSTATE 22P02 here. Payload's root
      // `afterError` hook (`@/plugins/databaseErrors`) fires from `routeError`, which a
      // handler that catches its own errors never reaches, so the mapping is asked for
      // directly. (sydevs/SahajCloud#670)
      // ⚠ Asked before the APIError arm below, which answers every other 4xx:
      // a cast failure is no `APIError`, so neither arm can take the other's.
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
