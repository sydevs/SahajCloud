import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  Config,
  GlobalAfterChangeHook,
} from 'payload'

import { CACHEABLE_GLOBALS, CACHEABLE_SLUGS, GLOBAL_DEPENDENT_TAGS } from './policy'
import { queueCachePurge } from './purge'

/**
 * `cachePlugin` — one cohesive edge-cache module for the public client-read
 * surface (#555). It owns three concerns:
 *
 * - **Policy** (`./policy`) — the single source of truth for which reads are
 *   cacheable, their per-collection TTLs, `Cache-Tag`s, and the shared header
 *   builder. Edge-safe (dependency-free).
 * - **Read-header application** across both surfaces, sharing that policy:
 *   - built-in REST reads (`GET /api/<collection>`) via the Next.js middleware
 *     (`./middleware`, wired through `src/middleware.ts`) — the generated
 *     `REST_GET` route stays thin;
 *   - the 9 custom endpoints via the in-handler `publicReadCacheHeaders`
 *     decorator (`./cacheHeaders`).
 * - **Purge-on-write** — the Payload plugin below (folded in from the former
 *   `cachePurge` plugin), best-effort Cloudflare purge for the collections and
 *   globals that back the cached reads. The Cloudflare edge is the only cache
 *   this app invalidates: one cache, one invalidation point. A write queues its
 *   tags rather than sending a request, so a bulk write sends one purge a
 *   window instead of one a row (`./purge`).
 *
 * NB: response-header emission for built-in reads lives in Next.js middleware,
 * not in this Payload plugin — Payload plugins can't hook HTTP response headers
 * on the built-in REST routes. This function only attaches the write-time purge
 * hooks; the middleware is registered separately at `src/middleware.ts`.
 */
export function cachePlugin(config: Config): Config {
  return {
    ...config,
    collections: config.collections?.map((collection) => {
      if (!CACHEABLE_SLUGS.has(collection.slug)) return collection

      const tag = collection.slug
      // A preview fixture write purges nothing: the zone's cache is production's.
      const afterChange: CollectionAfterChangeHook = ({ doc, req }) => {
        if (!req.context.fixture) queueCachePurge([tag], { logger: req.payload.logger })
        return doc
      }
      const afterDelete: CollectionAfterDeleteHook = ({ doc, req }) => {
        if (!req.context.fixture) queueCachePurge([tag], { logger: req.payload.logger })
        return doc
      }

      return {
        ...collection,
        hooks: {
          ...collection.hooks,
          afterChange: [...(collection.hooks?.afterChange ?? []), afterChange],
          afterDelete: [...(collection.hooks?.afterDelete ?? []), afterDelete],
        },
      }
    }),

    globals: config.globals?.map((global) => {
      if (!CACHEABLE_GLOBALS.has(global.slug)) return global

      const tags = [
        global.slug,
        ...(GLOBAL_DEPENDENT_TAGS[global.slug as keyof typeof GLOBAL_DEPENDENT_TAGS] ?? []),
      ]
      // A global has no delete, so there is no afterDelete half. `afterChange`
      // covers `publishSpecificLocale` too, which is the write that matters
      // most here: a client read is published-only and merged with English, so
      // publishing one locale changes what every client sees.
      const afterChange: GlobalAfterChangeHook = ({ doc, req }) => {
        // A preview fixture write purges nothing: the zone's cache is production's.
        if (!req.context.fixture) queueCachePurge(tags, { logger: req.payload.logger })
        return doc
      }

      return {
        ...global,
        hooks: {
          ...global.hooks,
          afterChange: [...(global.hooks?.afterChange ?? []), afterChange],
        },
      }
    }),
  }
}

export { publicReadCacheHeaders } from './cacheHeaders'
export { checkCloudflarePurge, flushCachePurges } from './purge'
