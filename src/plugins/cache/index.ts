import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  Config,
  GlobalAfterChangeHook,
} from 'payload'

import { CACHEABLE_GLOBALS, CACHEABLE_SLUGS, GLOBAL_DEPENDENT_TAGS } from './policy'
import { queueCachePurge } from './purge'

/**
 * `cachePlugin` — one cohesive edge-cache module for the public client-read surface (#555).
 *
 * `./policy` is the single source of truth for which reads are cacheable, their TTLs and
 * their `Cache-Tag`s, and stays dependency-free so the edge can run it. Both read surfaces
 * apply it: the middleware (`./middleware`, wired at `src/middleware.ts`) for built-in REST
 * reads, `publicReadCacheHeaders` (`./cacheHeaders`) for the custom endpoints. A write
 * queues its tags for `./purge` — the Cloudflare edge is the only cache this app invalidates.
 *
 * Payload plugins cannot hook response headers on the built-in REST routes, so this
 * function attaches the purge hooks alone; `src/middleware.ts` is registered separately.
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
