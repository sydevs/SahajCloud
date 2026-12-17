import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

import { isRecentlySeen } from '@/lib/clients/embedMetadata'
import { errorResponse, parseBody, requireClientAccess } from '@/lib/endpoints'
import { errorResponseDoc, refResponse } from '@/lib/openapi/operations'
import type { Client, ClientAppReport } from '@/payload-types'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'
import { getPgPool, quotedDbSchema } from '@/plugins/usage'

import { isAppClient } from '../access'

/** The request body, and the `ClientAppReportRequest` component published from it. */
export const appReportBody = z.object({
  channel: z
    .boolean()
    .describe(
      'Whether the app answers the `SahajAtlasHost` channel, which carries Share and files.',
    ),
})

/** Declared internal, as `POST /api/clients/report` is: the widget's own telemetry channel. */
const openapi = {
  tags: ['Websites / Apps'],
  'x-internal': true,
  summary: 'Report a map opened in an app',
  description:
    "Used by Sahaj Atlas to tell the CMS that a mobile app has opened the map with its key. Only an app's key is accepted.",
  operationId: 'clientAppReport',
  requestBody: {
    required: true,
    content: {
      'application/json': { schema: { $ref: '#/components/schemas/ClientAppReportRequest' } },
    },
  },
  responses: {
    '200': refResponse(
      'ClientAppReportResponse',
      'Report accepted. `updated` is false when nothing changed.',
    ),
    '400': errorResponseDoc('Invalid body.'),
    '403': errorResponseDoc(
      'Not an active API client, not an app’s key, or sent from a web page other than the map.',
    ),
  },
} satisfies CustomEndpointDocumentation & { 'x-internal'?: boolean }

/**
 * An app's counterpart to `POST /api/clients/report`: a WebView opens our page, not one of the
 * app's, so there is no mount to record — only that the map opened, and whether the app's Share
 * channel was there.
 *
 * `channelSeen` is kept once seen, rather than following the newest report: installed versions of
 * one app overlap for months, and following it would flap between them.
 *
 * One autocommit statement and no `payload.update`, and nothing written for a repeat within the
 * refresh window, both for the reasons `report.ts` gives.
 */
export const clientAppReport: Endpoint = {
  path: '/app-report',
  method: 'post',
  custom: { openapi },
  handler: async (req) => {
    const denied = requireClientAccess(req)
    if (denied) return denied

    const client = req.user as Client
    if (!isAppClient(client)) {
      return errorResponse('This key belongs to a website, not to an app.', 403)
    }

    const parsed = await parseBody(req, appReportBody)
    if (!parsed.ok) return parsed.response
    const { channel } = parsed.data

    const at = new Date().toISOString()
    const stored = client.appReport
    const updated =
      !stored || !isRecentlySeen(stored.lastSeen, at) || (channel && !stored.channelSeen)
    if (updated) {
      const pool = getPgPool(req)
      if (!pool) {
        reportHandlerFailure({
          extra: { clientId: client.id },
          handler: 'clients/app-report',
          logger: req.payload.logger,
          message: 'clientAppReport: Postgres pool unavailable; report dropped',
          status: 500,
        })
        return errorResponse('Could not record this report.', 500)
      }
      const report: ClientAppReport = { lastSeen: at, ...(channel ? { channelSeen: at } : {}) }
      await pool.query(
        `UPDATE ${quotedDbSchema(req)}.clients
         SET app_report = COALESCE(app_report, '{}'::jsonb) || $1::jsonb
         WHERE id = $2`,
        [JSON.stringify(report), client.id],
      )
    }
    return Response.json({ ok: true, updated })
  },
}
