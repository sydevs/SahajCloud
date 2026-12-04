/**
 * Client Read Parameters Documentation for OpenAPI
 *
 * Defines reusable parameter definitions for `select`, `populate`, `depth`,
 * `limit`, and `page` — query params that API clients pass on every read.
 *
 * `payload-oapi` documents neither `select` nor `populate` on generated CRUD
 * endpoints, and `depth` / `limit` / `page` / `locale` as bare types, so
 * `injectClientReadParameters()` in `specFilter.ts` walks the spec and adds
 * `$ref`s to these definitions on every collection GET operation.
 *
 * The descriptions emphasize PayloadCMS's bracket-notation requirement —
 * comma-separated strings get rejected by `validateClientQueryParamsHook` with
 * a 400. See `docs/rules/api-clients.md` for the format contract.
 */

import { LOCALES } from '@/lib/locales'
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
  description: `**Required for API clients.** Specifies which fields to include in the response.

**Format:** bracket notation, one key per field. Nested fields use nested brackets.

\`?select[title]=true&select[slug]=true\` → \`{ select: { title: true, slug: true } }\`

\`?select[meta][image]=true\` → \`{ select: { meta: { image: true } } }\`

⚠️ Comma-separated strings (\`?select=title,slug\`) are rejected with a 400 — PayloadCMS REST uses \`qs-esm\` to parse query strings into nested objects, not delimited strings.

**On rejection** the server returns:
\`\`\`json
{ "errors": [{ "message": "The \\"select\\" query parameter is required for API clients. Specify which fields you need in the response." }] }
\`\`\``,
} satisfies Parameter

/**
 * `populate` parameter. Required when `depth > 1`. Same bracket-notation rule
 * as `select`. Nested objects map collection slug → field selection.
 */
export const populateParameter = {
  ...DEEP_OBJECT_QUERY_PARAMETER,
  name: 'populate',
  schema: {
    type: 'object',
    additionalProperties: FIELD_SELECTION_VALUE_SCHEMA,
  },
  description: `**Required when \`depth > 1\`.** Specifies which fields to include on each populated relationship.

**Format:** bracket notation, keyed by collection slug.

\`?populate[narrators][name]=true&populate[narrators][slug]=true\` → \`{ populate: { narrators: { name: true, slug: true } } }\`

Populate \`true\` for an entire collection: \`?populate[narrators]=true\`.

⚠️ Same bracket-notation requirement as \`select\` — comma-separated or dot-path strings are rejected.

**On rejection at \`depth > 1\` without \`populate\`:**
\`\`\`json
{ "errors": [{ "message": "The \\"populate\\" query parameter is required when depth > 1." }] }
\`\`\``,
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
  description: `Number of relationship levels to populate.

- \`0\` — return raw relationship IDs (no nested objects).
- \`1\` — populate top-level relationships with their full doc.
- \`2\` — Payload's current server default when \`depth\` is omitted.
- \`3\` — maximum (server \`maxDepth\`); higher values are clamped down to 3, not rejected.
- \`>1\` — also populate the relationships **on** those docs. Requires \`populate\` to be set, or the request is rejected with a 400.

Pass \`depth=1\` or \`depth=0\` when you do not need nested relationship traversal. Keep \`depth\` as low as the client needs; deeper depths multiply query work.`,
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
  description: `Maximum number of docs to return in the \`docs\` array. Defaults to 10. Above ${MAX_CLIENT_LIMIT} the request is rejected with a 400 — paginate instead. An individual endpoint may cap it lower.

\`0\` is Payload's spelling of "no limit", and an unbounded read is rejected with a 400 — as is \`pagination=false\` sent without a \`limit\`, which means the same thing. Read ${MAX_CLIENT_LIMIT} at a time and walk the rest with \`page\`. \`pagination=false\` **with** a \`limit\` is bounded and still allowed: it only skips the \`totalDocs\` count.`,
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
  description: `1-based page number for paginated results. Combine with \`limit\` to slice the feed. Above ${MAX_CLIENT_PAGE} the request is rejected with a 400.`,
} satisfies Parameter

/**
 * `locale` parameter. `all` is the one value worth documenting beyond the
 * locale codes: it returns every locale as a `{ locale: value }` map instead of
 * resolving one, with no English fallback. On `pages` and `app-cards` that
 * includes `_status`, which is how a consumer asks which languages a document
 * is published in (#718).
 */
export const localeParameter = {
  ...PARAMETER_BASE,
  name: 'locale',
  schema: { type: 'string', enum: [...LOCALES.map((l) => l.code), 'all'] },
  description: `Locale for localized fields. Defaults to the request locale.

\`all\` returns every locale instead of resolving one: each localized field comes back as a \`{ locale: value }\` map, and no fallback is applied.

On \`pages\` and \`app-cards\`, \`_status\` is stored per locale, so \`?locale=all&select[_status]=true\` answers which languages a document is published in:

\`\`\`json
{ "docs": [ { "id": 12, "_status": { "en": "published", "de": "draft" } } ] }
\`\`\`

A locale is published only when it says \`published\`. A locale that was never translated is **absent** from the map, not \`draft\`.

⚠️ A client restricted to published documents reads \`_status\` and \`id\` only at \`locale=all\` — request content one locale at a time. See \`docs/rules/api-clients.md\`.`,
} satisfies Parameter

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
