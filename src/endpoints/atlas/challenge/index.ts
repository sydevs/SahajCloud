import type { ChallengeConfig } from './challengeDocument'
import type { Endpoint } from 'payload'

import { serverEnv } from '@/lib/env/server'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'
import { isProductionDeployment } from '@/plugins/storage/previewIsolation'

import { challengeParentAllowlist } from './allowlist'
import { challengeDocument } from './challengeDocument'
import { isParentAllowed, isTestSiteKey, readChallengeRequest } from './challengeRequest'

function respond(config: ChallengeConfig, status: number): Response {
  return new Response(challengeDocument(config), {
    status,
    // ⚠ **No `frame-ancestors`.** `next.config.ts` sets `Content-Security-Policy` on `/:path*`,
    // and Next drops a route's own header of that name (`next/dist/server/send-response.js`).
    // It also checks every ancestor, while the token only reaches the immediate parent — what
    // the posted origin pins — and a refused frame is silent, so the widget could only time out.
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // A refusal is never cached, so a domain an operator has just added works on the next
      // load. A rendered page is the visitor's own (it names their parent), so private only.
      'Cache-Control': status === 200 ? 'private, max-age=300' : 'no-store',
      // `api.js` and Turnstile's own frame then learn this page's origin, never its query.
      'Referrer-Policy': 'strict-origin',
      'X-Robots-Tag': 'noindex',
    },
  })
}

/**
 * GET /api/atlas/challenge?parent=<origin>&theme=<light|dark|auto>&language=<code>[&probe=1]
 *
 * The Turnstile challenge the Atlas widget frames (sydevs/SahajCloud#1072,
 * sydevs/SahajAtlasWeb#343). Turnstile checks the hostname of the document that renders it, so
 * this one deployment covers every partner page, and it holds both halves of the credential.
 *
 * ⚠ **Anonymous by necessity, so no `requireActiveClient`.** A frame navigation carries no
 * `Authorization` header, and the page reads nothing a client owns. For the same reason it is not
 * metered and carries no `custom.openapi`: it is a document the widget frames, not an API.
 */
export const atlasChallenge: Endpoint = {
  path: '/atlas/challenge',
  method: 'get',
  handler: async (req) => {
    const request = readChallengeRequest(req.query ?? {})
    const siteKey = serverEnv.TURNSTILE_SITE_KEY

    /**
     * The page's own 503: reported, then answered as a document rather than the JSON envelope,
     * because that is what the widget's frame renders.
     *
     * All three are `error` everywhere: `.env` is tracked and carries Cloudflare's test pair, so
     * every deployment configures this, unlike the Stream webhook dev leaves unset.
     */
    const unavailable = (message: string, error?: unknown): Response => {
      reportHandlerFailure({
        error,
        handler: 'atlas/challenge',
        logger: req.payload.logger,
        message,
        status: 503,
      })
      return respond({ refusal: 'unavailable' }, 503)
    }

    if (!siteKey) return unavailable('atlasChallenge: TURNSTILE_SITE_KEY is not set')
    if (isProductionDeployment() && isTestSiteKey(siteKey)) {
      return unavailable('atlasChallenge: production carries a Turnstile TEST key')
    }
    if (request.parent === null) return respond({ refusal: 'origin' }, 403)

    let patterns: string[]
    try {
      patterns = await challengeParentAllowlist(req.payload)
    } catch (error) {
      return unavailable('atlasChallenge: could not read the client allowlist', error)
    }

    // Only an allowed parent gets a challenge: `parent` must be an active client's domain, a
    // first-party frontend, or loopback (`challengeRequest.ts`), and the page posts every message
    // to exactly that origin (`challengeDocument.ts`).
    if (!isParentAllowed(request.parent, patterns)) return respond({ refusal: 'origin' }, 403)

    return respond({ ...request, parent: request.parent, siteKey }, 200)
  },
}
