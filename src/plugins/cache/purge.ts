import { serverEnv } from '@/lib/env'
import { railwayEnvironmentName } from '@/lib/env/deploymentEnvironment'

/**
 * Best-effort Cloudflare edge-cache purge.
 *
 * Purges by `Cache-Tag` or by exact `files` URL. It never throws: a failed
 * purge must not fail the content write that triggered it (the edge TTL is
 * the backstop invalidation).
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

/** The one request shape both the write-path purge and the weekly health check send. */
function postPurge(
  fetchFn: typeof fetch,
  zoneId: string,
  token: string,
  body: CachePurgeInput,
): Promise<Response> {
  return fetchFn(`${CF_API_BASE}/zones/${zoneId}/purge_cache`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(PURGE_TIMEOUT_MS),
  })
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
    const res = await postPurge(fetchFn, zoneId, token, body)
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

/** A tag no response carries, so purging it clears nothing but still needs the permission. */
export const PURGE_CHECK_TAG = 'sahajcloud-purge-permission-check'

export type PurgeHealth = { ok: true; skipped: boolean } | { ok: false; reason: string }

/**
 * Whether a purge would be accepted: sends a purge of `PURGE_CHECK_TAG`, which
 * clears nothing.
 *
 * Unlike `purgeCloudflareCache` it reports why it failed, because it exists to
 * be reported. A missing permission answers 403 with code 10000. The reason
 * names the status and Cloudflare's error codes, never the key.
 *
 * Outside production it skips, for the same reason `purgeCloudflareCache` does.
 */
export async function checkCloudflarePurge({
  fetchFn = fetch,
}: Pick<PurgeDeps, 'fetchFn'> = {}): Promise<PurgeHealth> {
  if (railwayEnvironmentName() !== 'production') return { ok: true, skipped: true }

  const zoneId = serverEnv.CLOUDFLARE_ZONE_ID
  const token = serverEnv.CLOUDFLARE_API_KEY
  if (!zoneId || !token) {
    const unset = [!zoneId && 'CLOUDFLARE_ZONE_ID', !token && 'CLOUDFLARE_API_KEY']
      .filter(Boolean)
      .join(' and ')
    return {
      ok: false,
      reason: `${unset} unset in production, so no content write purges the edge cache`,
    }
  }

  try {
    const res = await postPurge(fetchFn, zoneId, token, { tags: [PURGE_CHECK_TAG] })
    if (res.ok) return { ok: true, skipped: false }

    const payload = (await res.json().catch(() => null)) as {
      errors?: { code?: number; message?: string }[]
    } | null
    const codes = (payload?.errors ?? [])
      .map((error) => [error.code, error.message].filter(Boolean).join(' '))
      .filter(Boolean)
      .join('; ')
    return {
      ok: false,
      reason: `Cloudflare refused the purge with HTTP ${res.status}${codes ? ` (${codes})` : ''}`,
    }
  } catch (error) {
    return {
      ok: false,
      reason: `Cloudflare purge request failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}
