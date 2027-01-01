import type { LoginCollectionConfig } from '../types'
import type { Endpoint } from 'payload'

import { getServerUrl } from '@/lib/utilities/serverUrl'

import { signInPageUrl } from '../links'
import { preflight } from '../preflight'
import { recordReached } from '../reached'
import { createSession, sessionCookie } from '../session'

export const REDEEM_PATH = '/redeem'

/**
 * `POST /api/<slug>/redeem?token=…` — spend any delivered link for a session, and redirect.
 *
 * ⚠ **One route for both kinds, and the audiences stay separate.** The kind is read
 * off the verified audience, so a page link cannot be spent as a sign-in link. What
 * differs by kind is {@link preflight}'s per-kind rules.
 *
 * ⚠ **`POST` is the whole defence against a mail scanner spending the token.** Defender
 * Safe Links and Proofpoint `GET` every link in an inbound message before its recipient
 * sees it, so nothing here may answer a `GET` — the page the link addresses writes nothing.
 *
 * Auth: **intentionally anonymous** — the token is the credential; absent from the client spec.
 */
export function redeem(config: LoginCollectionConfig): Endpoint {
  const { slug } = config

  /**
   * Every refusal goes back to the page the link opened, still carrying it. That page runs
   * {@link preflight} itself, so it says why and offers the fix: a fresh link, or the form.
   */
  const refuse = (token: null | string) =>
    new Response(null, {
      status: 302,
      headers: {
        // `no-store` is load-bearing: the URL this answers carries the
        // credential in its query string.
        'Cache-Control': 'no-store',
        Location: signInPageUrl(config, token ?? ''),
        'Referrer-Policy': 'no-referrer',
      },
    })

  return {
    path: REDEEM_PATH,
    method: 'post',
    handler: async (req) => {
      const { payload } = req
      // ⚠ The token arrives in the query string, not the body: a custom Payload
      // endpoint is handed no parsed form body — `parseBody` reads JSON, which a form
      // submit does not send. The page's form carries the token in its action.
      const token = typeof req.query?.token === 'string' ? req.query.token : null
      const checked = await preflight({ config, payload, token })
      if (checked.status === 'refused') return refuse(token)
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
        if (!spent) return refuse(token)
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
