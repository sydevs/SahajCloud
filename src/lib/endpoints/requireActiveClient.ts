import type { PayloadRequest } from 'payload'

import { reportRejectedCredential } from '@/plugins/sentry/credentialRejection'

import { errorResponse } from './errorResponse'

/**
 * Active-client auth guard shared by the public client endpoints. Returns a `403`
 * {@link Response} when the request is **not** authenticated as an active `clients` user, or
 * `null` when it is allowed through — `Clients.enabled` is part of that gate, so an inactive
 * service's key is denied. Handlers short-circuit on a non-null return:
 *
 * ```typescript
 * const denied = requireActiveClient(req)
 * if (denied) return denied
 * ```
 */
export function requireActiveClient(req: PayloadRequest): Response | null {
  if (req.user?.collection !== 'clients' || req.user.enabled !== true) {
    // ⚠ The 403 below is RETURNED, never thrown, so Payload's root `afterError`
    // hook never sees it and cannot report the rejected key. Fifteen handlers
    // short-circuit on this one seam, `/api/atlas/seo` and `/api/atlas/sitemap`
    // among them, so reporting here covers all of them (#743).
    reportRejectedCredential(req)
    return errorResponse('You are not allowed to perform this action.', 403)
  }
  return null
}
