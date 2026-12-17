import type { LoginCollectionConfig } from '../types'
import type { Endpoint } from 'payload'

import { getServerUrl } from '@/lib/utilities/serverUrl'

import { preflight } from '../preflight'
import { recordReached } from '../reached'
import { createSession, sessionCookie } from '../session'

export const REDEEM_PATH = '/redeem'

/**
 * `POST /api/<slug>/redeem?token=…` — spend any delivered link for a session, and redirect.
 *
 * ⚠ **One route for all three kinds, and the audiences stay separate.** The token's own
 * audience picks its reader, which verifies that audience again, so an invitation cannot
 * be spent as a sign-in link. What differs by kind is {@link preflight}'s per-kind rules.
 *
 * ⚠ **`POST` is the whole defence against a mail scanner spending the token.** Defender
 * Safe Links and Proofpoint `GET` every link in an inbound message before its recipient
 * sees it, so nothing here may answer a `GET` — the page the link addresses writes nothing.
 *
 * Auth: **intentionally anonymous** — the token is the credential; absent from the client spec.
 */
export function redeem(config: LoginCollectionConfig): Endpoint {
  const { requestPagePath, slug } = config

  /**
   * Every refusal goes back to the page the link came from, which explains it and offers
   * the form that fixes it. Only an authentic-but-elapsed token (and, where the kind says
   * so, a spent one) is told apart: tampered, deleted or ineligible are all `invalid`,
   * because separating them would describe our checks to whoever is probing them.
   */
  const refuse = (reason: string) =>
    new Response(null, {
      status: 302,
      headers: {
        // `no-store` is load-bearing: the URL this answers carries the
        // credential in its query string.
        'Cache-Control': 'no-store',
        Location: `${getServerUrl()}${requestPagePath}?error=${reason}`,
        'Referrer-Policy': 'no-referrer',
      },
    })

  return {
    path: REDEEM_PATH,
    method: 'post',
    handler: async (req) => {
      const { payload } = req
      const checked = await preflight({
        config,
        payload,
        // ⚠ The token arrives in the query string, not the body: a custom Payload
        // endpoint is handed no parsed form body — `parseBody` reads JSON, which a form
        // submit does not send. The page's form carries the token in its action.
        token: typeof req.query?.token === 'string' ? req.query.token : null,
      })
      if (checked.status === 'refused') return refuse(checked.reason)
      const { account, rules } = checked

      // ⚠ One conditional UPDATE, because `preflight`'s spent check is a read:
      // two concurrent POSTs both pass it, and only the one that clears the
      // stamp may sign in. Payload's own `forgotPassword` reserves the same way.
      if (rules.spends) {
        const spent = await payload.db.updateOne({
          collection: slug,
          where: {
            and: [{ id: { equals: account.id } }, { magicLinkIssuedAt: { equals: rules.spends } }],
          },
          data: { magicLinkIssuedAt: null },
          options: { atomic: true },
        })
        if (!spent) return refuse('invalid')
      }

      // ⚠ Its own operation, not joined to `req`'s transaction: burning the token must
      // survive a failure to mint below. It must also precede the mint — the JWT strategy
      // yields no user while `_verified` is false. It writes nothing else: a page link
      // spends no stamp, so clearing `magicLinkIssuedAt` here would kill a live sign-in link.
      await recordReached({ account, config, payload })

      const cookie = sessionCookie(payload, slug, await createSession(payload, slug, account.id))

      await rules.afterRedeem?.({ account, payload }).catch((error: unknown) => {
        payload.logger.warn({ msg: `${REDEEM_PATH}: after-redeem step failed`, err: error })
      })

      // ⚠ It redirects rather than returning the user: the localized-roles hooks reshape
      // an auth *response* (`afterLogin` / `afterMe` / `afterRefresh`), so a hand-built
      // body here would carry flat, single-locale `roles`. `afterMe` resolves them on the
      // next `GET /api/<slug>/me`.
      return new Response(null, {
        status: 302,
        headers: {
          Location: `${getServerUrl()}${rules.redirectTo ?? payload.config.routes.admin}`,
          // ⚠ `Response.redirect()` returns immutable headers, so `Set-Cookie` cannot be
          // appended to one. Both 302s here are built by hand for that reason.
          'Set-Cookie': cookie,
        },
      })
    },
  }
}
