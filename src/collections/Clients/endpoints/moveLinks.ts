import type { Endpoint } from 'payload'

import { commitTransaction, initTransaction, killTransaction } from 'payload'

import { errorResponse, requireManagedClient } from '@/lib/endpoints'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { relationId } from '@/lib/utilities/relationId'
import { isAdminManager } from '@/plugins/access'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'

import { canHoldRegion, regionHolder } from '../regionClaim'

/**
 * POST /api/clients/:id/move-links
 *
 * Move a region's atlas links from the website holding them to this one, as one change: releasing
 * them first by hand left the region's links on We Meditate until somebody ran the next Check.
 *
 * Admins only, because it takes something from a website its caller may not manage. The website
 * must already be confirmed ({@link canHoldRegion}), so visitors never land on a page without a
 * map. The old website's nightly check cannot take them back: it reclaims only a region that
 * nobody holds.
 *
 * Admin-panel only, so it skips the API-client guard, as `requireManagedClient` explains.
 */
export const moveLinks: Endpoint = {
  path: '/:id/move-links',
  method: 'post',
  handler: async (req) => {
    if (!isAdminManager(req.user)) return errorResponse('Only an admin can move atlas links.', 403)
    const found = await requireManagedClient(req)
    if (!found.ok) return found.response
    const { client } = found

    const region = relationId(client.region)
    if (region == null || !canHoldRegion(client)) {
      return errorResponse(
        'Atlas links can move here once this website’s map is confirmed on its Install tab.',
        409,
      )
    }

    const txReq = localeIsolatedReq(req)
    const owned = await initTransaction(txReq)
    try {
      const holder = await regionHolder(txReq, region, client.id)
      const hold = (id: number, value: boolean) =>
        txReq.payload.update({
          collection: 'clients',
          id,
          data: { canonical: { owned: value } },
          depth: 0,
          overrideAccess: true,
          req: txReq,
        })
      if (holder) await hold(holder.id, false)
      await hold(client.id, true)
      if (owned) await commitTransaction(txReq)
    } catch (error) {
      if (owned) await killTransaction(txReq)
      reportHandlerFailure({
        error,
        extra: { clientId: client.id },
        handler: 'clients/move-links',
        logger: req.payload.logger,
        message: 'moveLinks: the region could not be moved',
        status: 500,
      })
      return errorResponse('The links could not be moved. Nothing was changed.', 500)
    }
    return Response.json({ ok: true })
  },
}
