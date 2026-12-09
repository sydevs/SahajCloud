import { z } from 'zod'

import { serverEnv } from '@/lib/env'
import { isProductionDeployment } from '@/plugins/storage/previewIsolation'

/**
 * Cloudflare edge-cache purge: the best-effort write-path purge, and the weekly
 * check that a purge would still be accepted.
 *
 * The write-path purge never throws: a failed purge must not fail the content
 * write that triggered it (the edge TTL is the backstop invalidation). The
 * check throws, because it exists to be reported.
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

function postPurge(
  fetchFn: typeof fetch,
  { zoneId, token }: { zoneId: string; token: string },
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
  const target = purgeTarget()
  if (target.kind !== 'ready') return false

  const body = input.tags?.length
    ? { tags: input.tags }
    : input.files?.length
      ? { files: input.files }
      : null
  if (!body) return false

  try {
    const res = await postPurge(fetchFn, target, body)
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

const PurgeResponseSchema = z.object({
  success: z.boolean().optional(),
  errors: z
    .array(z.object({ code: z.number().optional(), message: z.string().optional() }))
    .catch([]),
})

/**
 * Throws unless Cloudflare would accept a purge, by purging `PURGE_CHECK_TAG`.
 *
 * Cloudflare can answer 200 with `success: false`, so both are read. A missing
 * permission answers 403 with code 10000. The message names the status and
 * Cloudflare's error codes, never the key. Outside production it returns
 * without a request.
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

  const res = await postPurge(fetchFn, target, { tags: [PURGE_CHECK_TAG] })
  const body = PurgeResponseSchema.safeParse(await res.json().catch(() => null)).data
  if (res.ok && body?.success !== false) return

  const codes = (body?.errors ?? [])
    .map(({ code, message }) => [code, message].filter(Boolean).join(' '))
    .filter(Boolean)
  throw new Error(
    `Cloudflare refused the purge check with HTTP ${res.status}${codes.length ? ` (${codes.join('; ')})` : ''}`,
  )
}
