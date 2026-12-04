import type { LoginCollectionConfig, LoginDocument } from '../types'
import type { Endpoint } from 'payload'

import { recordReached } from '../reached'
import { readFollowToken } from '../token'

export const FOLLOW_PATH = '/follow'

/**
 * `GET /api/<slug>/follow?link=…` — the one stop a public link in a manager
 * email makes on its way to the page: record that the email reached its reader
 * (`recordReached`), then forward.
 *
 * ⚠ **The one route in this plugin that writes on a `GET`, and all it writes
 * is that flag.** A scanner that fetches the link confirms the address too —
 * accepted (owner decision, 2026-12-04). It mints no session and spends
 * nothing, and the page it forwards to is public, so the link never expires.
 *
 * The destination is the token's own signed `url`, never the request's, so the
 * route cannot be pointed anywhere else. A link that does not verify answers
 * 404 rather than guessing a destination.
 *
 * Auth: **intentionally anonymous** — the token is the credential, as on
 * `redeem`. Absent from the OpenAPI client spec for the same reason.
 */
export function follow(config: LoginCollectionConfig): Endpoint {
  return {
    path: FOLLOW_PATH,
    method: 'get',
    handler: async (req) => {
      const { payload } = req
      const read = await readFollowToken(
        typeof req.query?.link === 'string' ? req.query.link : null,
        payload.secret,
      )
      if (read.status !== 'valid' || read.claims.collection !== config.slug) {
        return new Response('This link is not valid.', {
          status: 404,
          headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
        })
      }

      try {
        const account = (await payload.findByID({
          collection: config.slug,
          id: read.claims.userId,
          depth: 0,
          // `joins` narrows per collection; see `preflight`.
          joins: false as never,
          overrideAccess: true,
          select: { _verified: true, ...config.select },
        })) as unknown as LoginDocument
        await recordReached({ account, config, payload })
      } catch (error) {
        // A deleted account, or a failed write: the reader still gets the page.
        payload.logger.warn({
          msg: `${FOLLOW_PATH}: could not record the click`,
          error: error instanceof Error ? error.message : String(error),
        })
      }

      return new Response(null, {
        status: 302,
        headers: {
          // The URL this answers carries the token in its query string.
          'Cache-Control': 'no-store',
          Location: read.claims.url,
          'Referrer-Policy': 'no-referrer',
        },
      })
    },
  }
}
