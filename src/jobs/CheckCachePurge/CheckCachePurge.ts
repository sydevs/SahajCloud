import type { TaskConfig } from 'payload'

import { checkCloudflarePurge } from '@/plugins/cache'

/**
 * Check weekly that the edge-cache purge still works, and fail loudly when it
 * does not.
 *
 * ⚠ **The write-path purge is silent by design**, so a lost zone, key or Cache
 * Purge permission would leave the edge serving stale content until its TTL
 * with nothing to say so. This is the only thing that looks. It throws a plain
 * `Error`, never `ExpectedJobFailure`: a missing key in production is the
 * deployment's own gap and must alert.
 */
export const CheckCachePurge: TaskConfig<'checkCachePurge'> = {
  slug: 'checkCachePurge',
  label: 'Check Cache Purge',
  // The retry waits for the next hourly tick, so one Cloudflare blip does not alert.
  retries: 1,
  concurrency: { key: () => 'checkCachePurge', exclusive: true },
  outputSchema: [],
  schedule: [{ cron: '0 8 * * 1', queue: 'nightly' }],
  handler: async () => {
    await checkCloudflarePurge()
    return { output: null }
  },
}
