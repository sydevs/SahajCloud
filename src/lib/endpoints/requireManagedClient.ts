import type { PayloadRequest } from 'payload'

import type { Client } from '@/payload-types'

import { errorResponse } from './errorResponse'
import { requireActiveManager } from './requireActiveManager'

/**
 * The service a `/clients/:id` manager endpoint acts on, or the refusal to answer with. Handlers
 * short-circuit on `ok: false`:
 *
 * ```typescript
 * const found = await requireManagedClient(req)
 * if (!found.ok) return found.response
 * ```
 *
 * ⚠ **`overrideAccess: false`, with the caller's own `req`.** {@link requireActiveManager} admits
 * any active manager with no document check, so the row's own read access — the document-manager
 * path (`docs/rules/access.md`) — is what decides whether this manager may touch this service. An
 * unlisted manager gets the 404, and these endpoints each spend outbound fetches or write columns
 * no PATCH of theirs reaches.
 */
export async function requireManagedClient(
  req: PayloadRequest,
): Promise<{ ok: true; client: Client } | { ok: false; response: Response }> {
  const denied = requireActiveManager(req)
  if (denied) return { ok: false, response: denied }

  const id = Number(req.routeParams?.id)
  if (!Number.isInteger(id)) {
    return { ok: false, response: errorResponse('Invalid website or app id.', 400) }
  }

  try {
    const client = await req.payload.findByID({
      collection: 'clients',
      depth: 0,
      id,
      overrideAccess: false,
      req,
    })
    return { ok: true, client }
  } catch {
    return { ok: false, response: errorResponse('Website or app not found.', 404) }
  }
}
