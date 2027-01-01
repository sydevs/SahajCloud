/**
 * Client Read Parameters Documentation for OpenAPI
 *
 * Reusable definitions for `select`, `populate`, `depth`, `limit` and `page` — the
 * query params API clients pass on every read.
 *
 * `payload-oapi` documents neither `select` nor `populate` on generated CRUD endpoints,
 * and `depth` / `limit` / `page` / `locale` only as bare types, so
 * `injectClientReadParameters()` in `specFilter.ts` adds `$ref`s to these on every GET.
 *
 * The descriptions emphasize bracket notation: a comma-separated string is rejected by
 * `validateClientQueryParamsHook` with a 400 (`docs/rules/api-clients.md`).
 */

import { LOCALE_CODES } from '@/lib/locales'
import type { Parameter, Schema } from '@/lib/openapi/operations'
// Deep import, not the `@/plugins/usage` barrel, which pulls the pg-pool seam.
import { MAX_CLIENT_LIMIT, MAX_CLIENT_PAGE } from '@/plugins/usage/constants'

const PARAMETER_BASE = {
  in: 'query' as const,
  required: false,
}

const DEEP_OBJECT_QUERY_PARAMETER = {
  ...PARAMETER_BASE,
  style: 'deepObject' as const,
  explode: true,
}

const FIELD_SELECTION_VALUE_SCHEMA: Schema = {
  oneOf: [
    { type: 'boolean' },
    {
      type: 'object',
      additionalProperties: true,
    },
  ],
}

/**
 * `select` parameter. Required for API clients on every read; rejected with 400
 * if missing or a non-object (e.g., comma-separated string). PayloadCMS REST
 * uses `qs-esm` bracket notation: `select[field]=true`.
 */
export const selectParameter = {
  ...DEEP_OBJECT_QUERY_PARAMETER,
  name: 'select',
  required: true,
  schema: {
    type: 'object',
    additionalProperties: FIELD_SELECTION_VALUE_SCHEMA,
  },
  description: `**Required.** Fields to return, in bracket notation: \`select[title]=true&select[meta][image]=true\`. A comma-separated list is rejected with a 400.`,
} satisfies Parameter

/**
 * `populate` parameter. Required when `depth > 1`. Same bracket-notation rule
 * as `select`. Nested objects map collection slug → field selection.
 */
const populateParameter = {
  ...DEEP_OBJECT_QUERY_PARAMETER,
  name: 'populate',
  schema: {
    type: 'object',
    additionalProperties: FIELD_SELECTION_VALUE_SCHEMA,
  },
  description: `**Required when \`depth > 1\`.** Fields to return on populated documents, keyed by collection: \`populate[narrators][name]=true\`, or \`populate[narrators]=true\` for all.`,
} satisfies Parameter

/**
 * `depth` parameter. Controls how many levels of relationships to populate.
 * Payload's server default is currently `2`; `0` returns raw IDs only; `>1`
 * requires `populate` to be set so clients can't accidentally fan out into the graph.
 * Capped at the server's `maxDepth` (3, set in `src/payload.config.ts`) — values
 * above it are clamped down, not rejected. Keep this `maximum` in sync with that config.
 */
export const depthParameter = {
  ...PARAMETER_BASE,
  name: 'depth',
  schema: {
    type: 'integer',
    minimum: 0,
    maximum: 3,
    default: 2,
  },
  description: `Relationship levels to populate: \`0\` returns IDs only. Defaults to 2; values above 3 are treated as 3. Above 1, \`populate\` is required.`,
} satisfies Parameter

/** `limit` parameter. Default 10, bounded at both ends by `validateClientQueryParamsHook` (#887, #889). */
export const limitParameter = {
  ...PARAMETER_BASE,
  name: 'limit',
  schema: {
    type: 'integer',
    minimum: 1,
    maximum: MAX_CLIENT_LIMIT,
    default: 10,
  },
  description: `Documents per page. Defaults to 10, at most ${MAX_CLIENT_LIMIT}; \`0\` (no limit) is rejected. Use \`page\` for more.`,
} satisfies Parameter

/** `page` parameter. 1-based, bounded by `validateClientQueryParamsHook` (#887). */
export const pageParameter = {
  ...PARAMETER_BASE,
  name: 'page',
  schema: {
    type: 'integer',
    minimum: 1,
    maximum: MAX_CLIENT_PAGE,
    default: 1,
  },
  description: `Page number, from 1, at most ${MAX_CLIENT_PAGE}.`,
} satisfies Parameter

/**
 * `locale` parameter. `all` returns every locale as a `{ locale: value }` map instead
 * of resolving one, with no English fallback. On `pages` and `app-cards` that includes
 * `_status`, which is how a consumer asks which languages a document is published in (#718).
 */
const localeParameter = {
  ...PARAMETER_BASE,
  name: 'locale',
  schema: { type: 'string', enum: [...LOCALE_CODES, 'all'] },
  description: `Locale for localized fields. \`all\` returns each localized field as a \`{ locale: value }\` map, with no fallback. On \`pages\` and \`app-cards\`, \`locale=all&select[_status]=true\` shows which locales are published; an untranslated locale is absent. A client limited to published documents reads only \`id\` and \`_status\` at \`locale=all\`.`,
} satisfies Parameter

/**
 * The `locale` parameter for an endpoint that renders **one** language, each saying in its own
 * words which of its fields follow it. `all` is absent on purpose: these answer a shape with no
 * room for a `{ locale: value }` map, and every locale of a field is on the collection's own read
 * for a consumer that wants them.
 */
export function singleLocaleParameter(description: string): Parameter {
  return {
    ...PARAMETER_BASE,
    name: 'locale',
    schema: { type: 'string', enum: LOCALE_CODES },
    description,
  }
}

/**
 * Map of all client-read parameters by name. Used by `injectClientReadParameters`
 * in `specFilter.ts` to register reusable definitions under
 * `components.parameters` and to look up which ones to attach per HTTP method.
 */
export const CLIENT_READ_PARAMETERS = {
  select: selectParameter,
  populate: populateParameter,
  depth: depthParameter,
  limit: limitParameter,
  page: pageParameter,
  locale: localeParameter,
} as const

/**
 * Parameter names to attach to collection LIST GET endpoints (`/api/{collection}`).
 * Includes pagination params since the endpoint returns a paginated result.
 */
export const LIST_PARAMETERS = ['select', 'populate', 'depth', 'limit', 'page', 'locale'] as const

/**
 * Parameter names to attach to findByID GET endpoints (`/api/{collection}/{id}`).
 * Excludes pagination since the response is a single doc.
 */
export const FIND_BY_ID_PARAMETERS = ['select', 'populate', 'depth', 'locale'] as const
