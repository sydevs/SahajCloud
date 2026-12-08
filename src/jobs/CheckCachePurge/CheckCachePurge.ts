import type { TaskConfig } from 'payload'

import { checkCloudflarePurge } from '@/plugins/cache/purge'

/**
 * Check weekly that the edge-cache purge still works, and fail loudly when it
 * does not.
 *
 * CADENCE: Mondays at 08:00 UTC, riding the hourly `nightly` autoRun, an hour
 * after `sendDigests`.
 *
 * ⚠ **The write-path purge is silent by design**, so a lost zone, key or Cache
 * Purge permission would leave the edge serving stale content until its TTL
 * with nothing to say so. This is the only thing that looks. It throws a plain
 * `Error`, never `ExpectedJobFailure`: a missing key in production is the
 * deployment's own gap and must alert. `installJobCapture` reports the throw to
 * Sentry at `error`. Outside production it succeeds without a request.
 */
export const CheckCachePurge: TaskConfig<'checkCachePurge'> = {
  slug: 'checkCachePurge',
  label: 'Check Cache Purge',
  retries: 1,
  concurrency: { key: () => 'checkCachePurge', exclusive: true },
  outputSchema: [{ name: 'skipped', type: 'checkbox', required: true }],
  schedule: [{ cron: '0 8 * * 1', queue: 'nightly' }],
  handler: async ({ req }) => {
    const result = await checkCloudflarePurge()
    if (!result.ok) throw new Error(`Edge-cache purge check failed: ${result.reason}`)

    req.payload.logger.info({ msg: 'CheckCachePurge complete', skipped: result.skipped })
    return { output: { skipped: result.skipped } }
  },
}
