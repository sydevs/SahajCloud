import type { LoginCollectionConfig } from '../types'
import type { Endpoint } from 'payload'

import { parseBody } from '@/lib/endpoints'
import { captureFailure } from '@/plugins/sentry/captureFailure'

import { issueMagicLink, magicLinkEmailSchema } from '../magicLinks'
import { sessionCookie } from '../session'

export const REQUEST_MAGIC_LINK_PATH = '/request-magic-link'

/** What every caller sees, whatever happened. */
const ACCEPTED = { ok: true } as const

/**
 * `POST /api/<slug>/request-magic-link` — trade an address for an emailed sign-in link.
 *
 * Auth: **intentionally anonymous** — an account that cannot sign in is who asks for a
 * link. Absent from the OpenAPI client spec: these collections are admin-only, in no project.
 *
 * ⚠ **The response is identical for every outcome** — a link sent, an unknown address, a
 * document `isEligible` rejects, a repeat inside the throttle window. Any difference is an
 * account-enumeration oracle, and a 429 would be the sharpest: real *and* recently used.
 *
 * ⚠ **One exception, on a Railway preview only** (behind Cloudflare Access and the proxy
 * gate, `src/middleware.ts`): `previewAutoSignIn` answers **any** address with a session.
 */
export function requestMagicLink(config: LoginCollectionConfig): Endpoint {
  return {
    path: REQUEST_MAGIC_LINK_PATH,
    method: 'post',
    handler: async (req) => {
      const parsed = await parseBody(req, magicLinkEmailSchema)
      if (!parsed.ok) return parsed.response

      try {
        const signedIn = await issueMagicLink({
          payload: req.payload,
          config,
          email: parsed.data.email,
          redirect: parsed.data.redirect,
        })
        if (signedIn) {
          return Response.json(
            { ...ACCEPTED, token: signedIn.token },
            { headers: { 'Set-Cookie': sessionCookie(req.payload, config.slug, signedIn.token) } },
          )
        }
      } catch (error) {
        // Never surfaced: a transport failure that reached the caller would be an
        // oracle too, since only a real address gets as far as a send.
        req.payload.logger.error({
          msg: 'requestMagicLink: could not issue a sign-in link',
          collection: config.slug,
          error: error instanceof Error ? error.message : String(error),
        })
        // The 202 below means `afterError` never sees this. ⚠ A database failure's message can
        // carry the typed address, an exposure a routed 500 already accepts.
        captureFailure({ error, req, source: 'signIn' })
      }

      return Response.json(ACCEPTED)
    },
  }
}
