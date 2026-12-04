import { serverEnv } from '@/lib/env'
import { railwayEnvironmentName } from '@/lib/env/deploymentEnvironment'

/**
 * Best-effort Cloudflare edge-cache purge.
 *
 * Purges by `Cache-Tag` or by exact `files` URL, authenticated with the
 * all-purpose `CLOUDFLARE_API_KEY`, which must carry the zone's Cache Purge
 * permission. It is a no-op — returning `false` — off the Railway `production`
 * environment, or when `CLOUDFLARE_ZONE_ID` or the key is unset. It never
 * throws: a failed purge must not fail the content write that triggered it (the
 * edge TTL is the backstop invalidation).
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

export interface CachePurgeInput {
  /** `Cache-Tag` values to purge. Takes precedence over `files`. */
  tags?: string[]
  /** Absolute URLs to purge. */
  files?: string[]
}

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

export async function purgeCloudflareCache(
  input: CachePurgeInput,
  { fetchFn = fetch, logger = NOOP_LOGGER }: PurgeDeps = {},
): Promise<boolean> {
  const zoneId = serverEnv.CLOUDFLARE_ZONE_ID
  const token = serverEnv.CLOUDFLARE_API_KEY
  if (railwayEnvironmentName() !== 'production' || !zoneId || !token) return false

  const body = input.tags?.length
    ? { tags: input.tags }
    : input.files?.length
      ? { files: input.files }
      : null
  if (!body) return false

  try {
    const res = await fetchFn(`${CF_API_BASE}/zones/${zoneId}/purge_cache`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(PURGE_TIMEOUT_MS),
    })
    if (!res.ok) {
      logger.warn({ msg: 'Cloudflare cache purge failed', status: res.status, purge: body })
      return false
    }
    return true
  } catch (error) {
    logger.warn({
      msg: 'Cloudflare cache purge error (ignored)',
      error: error instanceof Error ? error.message : String(error),
    })
    return false
  }
}
