/**
 * Usage Plugin for PayloadCMS
 *
 * Automatically applies the client read gates and usage tracking to all
 * collections. Rate limiting is Cloudflare's, at the edge.
 *
 * - beforeOperation: Usage tracking via an atomic Postgres UPDATE (counts once per top-level read)
 */

import type { ClientReadGate } from './hooks'
import type { CollectionSlug, Config } from 'payload'

import { resolveLivePreviewHook } from '@/lib/utilities/previewSecret'

import { SYSTEM_EXCLUSIONS } from './constants'
import {
  onlyOnCallerAuthority,
  usageTrackingBeforeOperationHook,
  validateClientOriginHook,
  validateClientQueryParamsHook,
} from './hooks'
import { resetUsageTask } from './tasks'

/**
 * The three gates, in the order they must run: origin enforcement first, so a
 * disallowed origin is refused before any accounting; usage tracking last, so it
 * counts once per top-level read. Declared once for collections and globals
 * alike (#710) — two copies could drift in order, a security difference.
 */
const BEFORE_OPERATION_HOOKS: ClientReadGate[] = [
  validateClientOriginHook,
  validateClientQueryParamsHook,
  usageTrackingBeforeOperationHook,
]

/**
 * Usage Plugin for PayloadCMS
 *
 * @example
 * ```typescript
 * plugins: [
 *   usagePlugin({ enabled: true }),
 * ]
 * ```
 */
export function usagePlugin(
  options: { enabled?: boolean; exclude?: CollectionSlug[] } = {},
): (config: Config) => Config {
  const { enabled = true, exclude = [] } = options

  if (!enabled) {
    return (config: Config) => config
  }

  // Build exclusion set
  const exclusions = new Set<CollectionSlug>([...SYSTEM_EXCLUSIONS, 'clients', ...exclude])

  return (config: Config): Config => ({
    ...config,

    collections: config.collections?.map((collection) => {
      if (exclusions.has(collection.slug as CollectionSlug)) {
        return collection
      }

      return {
        ...collection,
        hooks: {
          ...collection.hooks,
          beforeOperation: [
            ...(collection.hooks?.beforeOperation || []),
            // ⚠ **Registered first, and riding on this plugin's `enabled` flag**
            // (`!isE2ETest` in `payload.config.ts`): `E2E_TEST=true` would
            // unregister the resolver, and live preview would silently serve
            // published content. Nothing sets it; if E2E does, register it alone.
            resolveLivePreviewHook,
            ...BEFORE_OPERATION_HOOKS,
          ],
        },
      }
    }),

    // Globals get the same three gates (#710): `GET /api/globals/<slug>` was
    // unmetered and outside origin enforcement, and every atlas widget boot and
    // WeMeditateWeb request reads one. `exclusions` names collections only, and
    // no global is a Payload system collection, so every global is wrapped.
    globals: config.globals?.map((global) => ({
      ...global,
      hooks: {
        ...global.hooks,
        beforeOperation: [
          ...(global.hooks?.beforeOperation || []),
          // ⚠ Deliberately NOT wrapped in `onlyOnCallerAuthority`, unlike the
          // gates. That wrapper skips a global read made on internal authority,
          // right for metering and origin checks and wrong here: this resolves a
          // fact about the request, and an unresolved verdict reads as "no preview".
          resolveLivePreviewHook,
          ...BEFORE_OPERATION_HOOKS.map(onlyOnCallerAuthority),
        ],
      },
    })),

    jobs: {
      ...config.jobs,
      tasks: [...(config.jobs?.tasks || []), resetUsageTask],
    },
  })
}
