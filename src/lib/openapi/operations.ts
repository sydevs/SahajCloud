import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

/**
 * Building blocks for the `custom.openapi` operation an endpoint documents
 * itself with (`docs/rules/openapi.md`). Typed off `CustomEndpointDocumentation`
 * so they stay assignable to it without a direct `openapi-types` dependency.
 */

export type Parameter = Exclude<
  NonNullable<CustomEndpointDocumentation['parameters']>[number],
  { $ref: string }
>
export type Schema = Exclude<NonNullable<Parameter['schema']>, { $ref: string }>

// Unexported: an endpoint writes `satisfies CustomEndpointDocumentation`, and exporting this name
// would shadow the Fetch `Response` the handlers return.
type Response = Exclude<
  NonNullable<CustomEndpointDocumentation['responses']>[string],
  { $ref: string }
>
// `Schema` cannot spell `type: ['integer', 'null']`: openapi-types gives a parameter the 3.0
// schema type, and only the response side carries the 3.1 one.
type BodySchema = NonNullable<NonNullable<Response['content']>[string]['schema']>
type ResponseSchema = Exclude<BodySchema, { $ref: string }>

/** A JSON response with the given body schema. */
export const jsonResponse = (schema: BodySchema, description: string): Response => ({
  description,
  content: { 'application/json': { schema } },
})

/** A JSON response whose body is the named component schema. */
export const refResponse = (name: string, description: string): Response =>
  jsonResponse({ $ref: `#/components/schemas/${name}` }, description)

/** A comma-separated list of integer IDs in a query parameter, e.g. `1,2,3`. */
export const idListParam = (name: string, description: string, required = false): Parameter => ({
  name,
  in: 'query',
  required,
  description,
  schema: { type: 'string', pattern: '^\\d+(,\\d+)*$' },
})

/**
 * The `audiences` query parameter accepted by the three `/for-audience` data
 * endpoints. Comma-separated positive integers; server dedupes + sorts so
 * equivalent client requests collapse to the same edge-cache key. Mobile
 * clients are expected to call `/api/audiences/for-user` first and pass the
 * resulting ID list back.
 *
 * Mirrors the Zod schema in `src/lib/audiences/audiencesQueryParam.ts`.
 */
export const audiencesIdsParam = idListParam(
  'audiences',
  'Comma-separated audience IDs from `GET /api/audiences/for-user`, e.g. `1,2,3`.',
  true,
)

/** A `{id}`-style path parameter. Payload reads a route param as a string, whatever it holds. */
export const pathIdParam = (name: string, description: string): Parameter => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string' },
})

/**
 * Payload's list-envelope pagination metadata, beside `docs`. Shared with
 * `EventFeatureCollection` (`@/plugins/openapi/endpointSchemas`), which carries the same members
 * on a GeoJSON FeatureCollection.
 */
export const PAGINATION_PROPERTIES: NonNullable<ResponseSchema['properties']> = {
  totalDocs: { type: 'integer' },
  limit: { type: 'integer' },
  totalPages: { type: 'integer' },
  page: { type: 'integer' },
  pagingCounter: { type: 'integer' },
  hasPrevPage: { type: 'boolean' },
  hasNextPage: { type: 'boolean' },
  prevPage: { type: ['integer', 'null'] },
  nextPage: { type: ['integer', 'null'] },
}

/**
 * A `{ docs: [...] }` body. `paginated` adds the full Payload list envelope, matching the
 * built-in collection list endpoints — use it for a custom endpoint that returns
 * `Response.json({ ...payloadFindResult })` unchanged except for `docs` ordering.
 */
export const docsResponse = (
  itemSchemaRef: string,
  description: string,
  { paginated = false }: { paginated?: boolean } = {},
): Response =>
  jsonResponse(
    {
      type: 'object',
      required: paginated ? ['docs', ...Object.keys(PAGINATION_PROPERTIES)] : ['docs'],
      properties: {
        docs: { type: 'array', items: { $ref: itemSchemaRef } },
        ...(paginated ? PAGINATION_PROPERTIES : {}),
      },
    },
    description,
  )

/**
 * The `{ docs, source, relevanceCount }` body the two relevance endpoints answer —
 * `/meditations/{id}/related-lectures` and its mirror `/lectures/{id}/related-meditations`.
 * `sources` names that endpoint's two selection strategies, relevance first.
 */
export const relevanceDocsResponse = (
  itemSchemaRef: string,
  sources: readonly [string, string],
  description: string,
): Response =>
  jsonResponse(
    {
      type: 'object',
      required: ['docs', 'source', 'relevanceCount'],
      properties: {
        docs: { type: 'array', items: { $ref: itemSchemaRef } },
        source: {
          type: 'string',
          enum: [...sources],
          description: 'Which selection strategy produced `docs`.',
        },
        relevanceCount: {
          type: 'integer',
          description: 'Number of leading `docs` that are genuine relevance matches.',
        },
      },
    },
    description,
  )

/**
 * Every custom endpoint answers a 4xx with `{ errors: [...] }` — Zod-validated
 * ones return `parsed.error.issues` directly, the rest `[{ message }]` — which
 * is the `ErrorResponse` component (`@/plugins/openapi`).
 */
export const errorResponseDoc = (description: string): Response =>
  refResponse('ErrorResponse', description)

/** The 403 a client endpoint answers when the caller is not an active API client. */
export const CLIENT_FORBIDDEN = 'Caller is not an active API client.'

/** The 400 a client endpoint answers when its query fails validation. */
export const QUERY_INVALID = 'Query param validation failed.'

/** The 403 every root Atlas endpoint answers: no client guard passed, or the origin gate. */
export const ROOT_ENDPOINT_FORBIDDEN =
  'Not an active API client, or the request is not from the client’s domain.'

/** A Zod schema as the OpenAPI 3.1 schema object (JSON Schema 2020-12) it describes. */
export function fromZod(schema: z.ZodType): Schema {
  const { $schema: _dialect, ...described } = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    reused: 'inline',
  })
  return described as Schema
}

/** A handler's own query schema, as the parameters it documents: one per key. */
export function queryParameters(query: z.ZodObject): Parameter[] {
  return Object.entries(query.shape).map(([name, field]) => {
    const { description, ...schema } = fromZod(field as z.ZodType)
    return {
      name,
      in: 'query',
      required: !(field as z.ZodType).safeParse(undefined).success,
      schema: schema as Schema,
      ...(typeof description === 'string' ? { description } : {}),
    }
  })
}
