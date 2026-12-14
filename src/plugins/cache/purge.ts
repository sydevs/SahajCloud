import pRetry from 'p-retry'

import { serverEnv } from '@/lib/env'
import { CloudflareEnvelopeSchema } from '@/plugins/storage/cloudflareSchemas'
import { isProductionDeployment } from '@/plugins/storage/previewIsolation'

/**
 * Cloudflare edge-cache purge: the best-effort write-path purge, and the weekly
 * check that a purge would still be accepted.
 *
 * The write-path purge never throws: a failed purge must not fail the content
 * write that triggered it (the edge TTL is the backstop invalidation). The
 * check throws, because it exists to be reported.
 *
 * ⚠ **A write queues a tag, and the queue is the only way in.** One purge
 * carries every tag dirtied inside {@link COALESCE_WINDOW_MS}, so a burst
 * cannot spend the rate limit a row at a time (#1394). A caller that exits
 * rather than serving has to {@link flushCachePurges} first.
 *
 * ⚠ **Production only, by environment name.** PR previews fork production's
 * variables, so they carry the same key and zone, but the zone's cache is
 * production's: a preview edit must not purge it.
 *
 * See `DEPLOYMENT.md` § Edge Cache for the token scope and what an unset zone
 * costs.
 *
 * See `cachePlugin`'s write hooks (`index.ts`) for the callers and `./policy`
 * (`CACHEABLE_SLUGS`, `CACHEABLE_GLOBALS`) for the `Cache-Tag`s these
 * correspond to.
 */

const CF_API_BASE = 'https://api.cloudflare.com/client/v4'
const PURGE_TIMEOUT_MS = 5_000

/**
 * How long a dirtied tag waits for company before its purge is sent.
 *
 * Measured from the first write of a burst, not the last, so a run that writes
 * without pause still purges every second instead of only at its end.
 */
const COALESCE_WINDOW_MS = 1_000

/**
 * ⚠ **Three attempts of 5 s, 2 s then 4 s apart, bound one purge at about
 * 21 s** — what `exitAfterFlush` holds an operator script's exit for.
 */
const MAX_PURGE_ATTEMPTS = 3
const PURGE_BACKOFF_MS = 2_000

/** Cloudflare's own rate-limit code, which it also answers below a 429. */
const RATE_LIMIT_CODE = 1134

/** Minimal logger surface — `req.payload.logger` (pino) satisfies it. */
interface PurgeLogger {
  warn: (obj: Record<string, unknown>) => void
}

/** No-op fallback so a logger-less purge stays silent and never crashes. */
const NOOP_LOGGER: PurgeLogger = { warn: () => {} }

export interface PurgeDeps {
  fetchFn?: typeof fetch
  logger?: PurgeLogger
}

type PurgeTarget =
  | { kind: 'off' }
  | { kind: 'unset'; missing: string[] }
  | { kind: 'ready'; zoneId: string; token: string }

function purgeTarget(): PurgeTarget {
  if (!isProductionDeployment()) return { kind: 'off' }
  const zoneId = serverEnv.CLOUDFLARE_ZONE_ID
  const token = serverEnv.CLOUDFLARE_API_KEY
  if (zoneId && token) return { kind: 'ready', zoneId, token }
  return {
    kind: 'unset',
    missing: [!zoneId && 'CLOUDFLARE_ZONE_ID', !token && 'CLOUDFLARE_API_KEY'].filter(
      (name): name is string => Boolean(name),
    ),
  }
}

/**
 * Why Cloudflare refused, naming the status and its error codes, never the key.
 * An `Error` because `pRetry` decides on what it is thrown.
 */
class PurgeRefused extends Error {
  constructor(
    reason: string,
    /** Whether asking again could be answered differently. */
    readonly rateLimited: boolean,
  ) {
    super(reason)
  }
}

/**
 * Sends the purge and reads its one answer: `null` when Cloudflare accepted it,
 * else why it did not.
 *
 * ⚠ **Cloudflare answers some refusals `200` with `success: false`**, so a
 * status test alone accepts them silently. Reading the answer here is what
 * gives both callers that rule.
 */
async function postPurge(
  fetchFn: typeof fetch,
  { zoneId, token }: { zoneId: string; token: string },
  tags: string[],
): Promise<PurgeRefused | null> {
  const res = await fetchFn(`${CF_API_BASE}/zones/${zoneId}/purge_cache`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags }),
    signal: AbortSignal.timeout(PURGE_TIMEOUT_MS),
  })

  const envelope = CloudflareEnvelopeSchema.safeParse(await res.json().catch(() => null)).data
  if (res.ok && envelope?.success !== false) return null

  const errors = envelope?.errors ?? []
  const codes = errors
    .map(({ code, message }) => [code, message].filter(Boolean).join(' '))
    .filter(Boolean)
  return new PurgeRefused(
    `HTTP ${res.status}${codes.length ? ` (${codes.join('; ')})` : ''}`,
    res.status === 429 || errors.some(({ code }) => code === RATE_LIMIT_CODE),
  )
}

const dirtyTags = new Set<string>()
let draining: Promise<void> | null = null
/** The latest queuer's, since every write in a server passes the same logger. */
let drainDeps: PurgeDeps = {}

/**
 * Marks `tags` dirty, to be purged with everything else dirtied around them.
 *
 * Returns at once, and never rejects: the write that queued the purge must not
 * fail with it. A tag queued while the previous window's request is in flight
 * opens a fresh window rather than joining the batch already sent.
 */
export function queueCachePurge(tags: string[], deps: PurgeDeps = {}): void {
  // Outside production there is nothing to send, so start no window either.
  if (!tags.length || purgeTarget().kind !== 'ready') return
  for (const tag of tags) dirtyTags.add(tag)
  drainDeps = deps
  draining ??= drain()
}

/** One window, then one purge of what it collected, until nothing is dirty. */
async function drain(): Promise<void> {
  try {
    while (dirtyTags.size) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, COALESCE_WINDOW_MS).unref?.()
      })
      const tags = [...dirtyTags]
      dirtyTags.clear()
      await send(tags, drainDeps)
    }
  } finally {
    // Never left holding a settled promise: `draining` is also what re-arms the
    // loop, so a stranded one would drop every purge for the process's life.
    draining = null
  }
}

/**
 * Sends one batch, asking again only where Cloudflare rate-limited it, and
 * warns once when it is finally refused. Never throws: a failed purge must not
 * fail the content write behind it, and the edge TTL is the backstop.
 */
async function send(
  tags: string[],
  { fetchFn = fetch, logger = NOOP_LOGGER }: PurgeDeps,
): Promise<void> {
  const target = purgeTarget()
  if (target.kind !== 'ready') return

  try {
    await pRetry(
      async () => {
        const refusal = await postPurge(fetchFn, target, tags)
        if (refusal) throw refusal
      },
      {
        // `MAX_PURGE_ATTEMPTS` counts attempts; `retries` counts the ones after the first.
        retries: MAX_PURGE_ATTEMPTS - 1,
        minTimeout: PURGE_BACKOFF_MS,
        shouldRetry: ({ error }) => error instanceof PurgeRefused && error.rateLimited,
      },
    )
  } catch (error) {
    if (error instanceof PurgeRefused) {
      logger.warn({ msg: 'Cloudflare cache purge failed', reason: error.message, tags })
    } else {
      logger.warn({
        msg: 'Cloudflare cache purge error (ignored)',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

/**
 * Resolves once every queued purge has been sent and answered.
 *
 * An operator script awaits this before it exits, or the trailing purge its
 * last writes queued is dropped and the edge serves the pre-write data until
 * the tag's TTL runs out.
 */
export function flushCachePurges(): Promise<void> {
  return draining ?? Promise.resolve()
}

/** A tag no response carries, so purging it clears nothing but still needs the permission. */
export const PURGE_CHECK_TAG = 'sahajcloud-purge-permission-check'

/**
 * Throws unless Cloudflare would accept a purge, by purging `PURGE_CHECK_TAG`.
 * It sends its own request, outside the write queue, so a pass cannot report a
 * purge that never went out.
 *
 * A missing permission answers 403 with code 10000. Outside production it
 * returns without a request.
 */
export async function checkCloudflarePurge({
  fetchFn = fetch,
}: Pick<PurgeDeps, 'fetchFn'> = {}): Promise<void> {
  const target = purgeTarget()
  if (target.kind === 'off') return
  if (target.kind === 'unset') {
    throw new Error(
      `${target.missing.join(' and ')} unset in production, so no content write purges the edge cache`,
    )
  }

  const refusal = await postPurge(fetchFn, target, [PURGE_CHECK_TAG])
  if (refusal) throw new Error(`Cloudflare refused the purge check with ${refusal.message}`)
}
