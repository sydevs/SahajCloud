import type { sql } from '@payloadcms/db-postgres/drizzle'
import type { Payload, PayloadRequest } from 'payload'

/** One statement's worth of Drizzle. */
export interface Executor {
  execute: (query: ReturnType<typeof sql>) => Promise<unknown>
}

/**
 * The request's own transaction, or the adapter's connection where it has none.
 * `src/plugins/usage/db.ts` holds the same narrow cast for the pool and owns the reasoning
 * for casting at all. A request naming a transaction the adapter no longer holds falls back
 * to the plain connection, as `getTransaction` does: a committed session leaves no row lock.
 */
export async function session(
  payload: Payload,
  req: PayloadRequest | undefined,
): Promise<Executor> {
  const adapter = payload.db as unknown as {
    drizzle: Executor
    sessions: Record<string, { db: Executor }>
  }
  const transactionId = req?.transactionID === undefined ? undefined : await req.transactionID
  if (transactionId === undefined) return adapter.drizzle
  return adapter.sessions[String(transactionId)]?.db ?? adapter.drizzle
}
