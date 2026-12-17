/**
 * Answer a Postgres cast failure with a 400 instead of a 500.
 *
 * Payload's root `afterError` hook rebuilds the response and the status code from what the
 * hook returns (`payload/dist/utilities/routeError.js`), so the response is rebuilt here
 * rather than the query pre-validated. Recognition is pure, in `@/lib/databaseErrors`; the
 * reasoning is in `src/plugins/sentry/AGENTS.md`. (sydevs/SahajCloud#670)
 *
 * ⚠ **Payload's own REST routes only.** `routeError` invokes root `afterError` hooks, so a
 * custom endpoint that catches its own errors must call `mapPostgresCastError` itself, as
 * `Events/endpoints/geojson.ts` does. GraphQL reads `graphqlResult`, which this never sets.
 */
import type { Config } from 'payload'

import { INVALID_TEXT_REPRESENTATION, mapPostgresCastError } from '@/lib/databaseErrors'

/**
 * Map database errors that are the caller's mistake onto client errors.
 *
 * @example
 * ```typescript
 * import { databaseErrorPlugin } from '@/plugins/databaseErrors'
 *
 * plugins: [
 *   databaseErrorPlugin(),
 * ]
 * ```
 */
export const databaseErrorPlugin =
  () =>
  (config: Config): Config => ({
    ...config,
    hooks: {
      ...config.hooks,
      afterError: [
        ...(config.hooks?.afterError ?? []),
        ({ error, req }) => {
          const mapped = mapPostgresCastError(error)
          if (!mapped) return

          // Named in the application logs, so a rejection stays diagnosable without Sentry.
          //
          // ⚠ **Additive, not a downgrade.** `routeError` already logged this at ERROR with
          // the full stack, and `loggingLevels` cannot reach it — it keys on `err.name`, which
          // `DrizzleQueryError` never sets. ERROR alerting still fires; only Sentry stops.
          req.payload.logger.warn({
            msg: 'Rejected a request Postgres could not cast',
            clientId: req.user?.id,
            detail: mapped.message,
            sqlstate: INVALID_TEXT_REPRESENTATION,
            url: req.url,
          })

          // `{ errors: [{ message, code }] }` is the shape every other error in this API
          // uses, and both keys are in the published `ErrorResponse` schema
          // (`@/plugins/openapi/endpointSchemas`). The SQLSTATE is the machine-readable
          // half, so a client can branch on the cause without parsing Postgres prose.
          return {
            response: {
              errors: [{ code: INVALID_TEXT_REPRESENTATION, message: mapped.message }],
            },
            status: mapped.status,
          }
        },
      ],
    },
  })
