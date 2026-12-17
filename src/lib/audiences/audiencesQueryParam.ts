import { z } from 'zod'

/**
 * The `audiences` query param the three `/for-audience` data endpoints accept: comma-separated
 * positive integers (`audiences=3,1,2`). One canonical form keeps the OpenAPI shape simple and
 * the cache-key permutation predictable; repeated params (`audiences=3&audiences=1`), which
 * `qs-esm` parses into an array, are joined with commas and run through the same parser.
 *
 * The list is **deduplicated and sorted ascending**, so equivalent requests share an edge-cache
 * entry rather than one per permutation.
 *
 * Empty input is a 400: it means "no audiences match this user", and a caller that read
 * `/api/audiences/for-user` can short-circuit rather than fire a known-empty request.
 */
export const audiencesQueryParamSchema = z
  .preprocess(
    (value) => {
      if (Array.isArray(value)) return value.join(',')
      return value
    },
    z.string({ error: 'audiences must be a comma-separated string of IDs' }),
  )
  .transform((raw, ctx) => {
    const parts = raw
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length > 0)

    const ids: number[] = []
    for (const part of parts) {
      if (!/^\d+$/.test(part)) {
        ctx.addIssue({
          code: 'custom',
          message: `Invalid audience ID: "${part}"`,
        })
        return z.NEVER
      }
      ids.push(parseInt(part, 10))
    }

    if (ids.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'audiences must be a non-empty list of comma-separated IDs',
      })
      return z.NEVER
    }

    const dedupedIds = [...new Set(ids)].sort((a, b) => a - b)

    if (dedupedIds.length > 1000) {
      ctx.addIssue({
        code: 'custom',
        message: 'audiences list must not exceed 1000 unique IDs',
      })
      return z.NEVER
    }

    return dedupedIds
  })
