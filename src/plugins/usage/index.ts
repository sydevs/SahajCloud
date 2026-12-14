/**
 * Usage Plugin
 *
 * The client read gates and usage tracking. Rate limiting is Cloudflare's, at the edge.
 *
 * @example
 * ```typescript
 * import { usagePlugin } from '@/plugins/usage'
 *
 * plugins: [
 *   usagePlugin({ enabled: true }),
 * ]
 * ```
 */

// Main plugin export
export { usagePlugin } from './usagePlugin'

// Hook exports (for testing)
export { countClientRead } from './hooks'

// Origin/Referer enforcement helpers (for testing)
export { isHostAllowed, normalizeHost } from './originEnforcement'

// Raw-SQL seam — the pg pool behind Payload's adapter plus its schema, quoted.
// Shared by anything that has to write a `clients` row outside the request
// transaction (usage counters, the embed-report merge, the verification job).
export { getPgPool, quotedDbSchema } from './db'

// Task configs (for testing)
export { resetUsageTask } from './tasks'

// Abuse detection utilities
export { abuseScoreSchema, calculateAbuseScore } from './abuse'
