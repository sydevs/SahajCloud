/**
 * Postgres Wake — on a Railway PR preview, the database adapter retries a
 * connection while a sleeping Postgres wakes. See `retryWhilePostgresWakes`.
 */
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { DatabaseAdapterObj } from 'payload'

import { railwayEnvironmentName } from '@/lib/env/deploymentEnvironment'
import { isPreviewEnvironmentName } from '@/lib/preview/proxy'

import { withWakeRetry } from './wakeRetry'

/**
 * `adapter`, retrying each connection while a PR preview's Postgres wakes; untouched elsewhere.
 *
 * ⚠ A preview's Postgres sleeps when idle (DEPLOYMENT.md) and refuses the connection that
 * wakes it. Unretried, `request-magic-link` answers that failure as a 200 with no token,
 * which is how it broke CI's fixture fill.
 *
 * The retry wraps the adapter's own `pg` rather than passing ours through the `pg` option,
 * so a preview runs the driver version production does. ⚠ `init` is the seam because the
 * adapter builds its pool later, in its own `connect()`: that pool's first connection is
 * an unretried `pool.connect()`, whose refusal is the error that fails init.
 */
export const retryWhilePostgresWakes = (
  adapter: DatabaseAdapterObj<PostgresAdapter>,
): DatabaseAdapterObj<PostgresAdapter> => {
  if (!isPreviewEnvironmentName(railwayEnvironmentName())) return adapter
  return {
    ...adapter,
    init: (args) => {
      const db = adapter.init(args)
      db.pg = withWakeRetry(db.pg, {
        onWaking: (err) =>
          args.payload.logger.info(
            { err },
            'Postgres refused a connection; retrying while it wakes',
          ),
      })
      return db
    },
  }
}
