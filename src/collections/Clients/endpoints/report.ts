import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

import { ROUTING_MODES } from '@/lib/clients/canonical'
import {
  EMBED_MODES,
  MAX_MOUNT_KEY_LENGTH,
  mergeEmbedReport,
  parseMountKey,
} from '@/lib/clients/embedMetadata'
import { siteHosts } from '@/lib/clients/site'
import { errorResponse, parseBody, requireClientAccess } from '@/lib/endpoints'
import { errorResponseDoc } from '@/lib/openapi/operations'
import type { Client } from '@/payload-types'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'
import { getPgPool, isHostAllowed, quotedDbSchema } from '@/plugins/usage'

/**
 * Merge one mount into `embed_metadata` as a single atomic statement.
 *
 * **Not `payload.update`.** The other party is another request, never this one — `clients` is
 * excluded from the usage plugin, so nothing meters this route. Every *metered* read under the same
 * client key increments `usage_daily_requests` on this very row in autocommit, from the same pool
 * Payload runs request transactions on (`getPgPool`), and a widget boot issues several on the same
 * page load as this report. `payload.update` would hold the row for the life of this request's
 * transaction, so each of those blocks on `Lock: transactionid` — the wait to look for in
 * `pg_stat_activity` — while holding a connection that transaction may itself need. A single
 * autocommit statement has no transaction to hold the row in.
 *
 * `||` also merges server-side, which closes the read-modify-write window: two mounts of one site
 * reporting at the same instant both land instead of one overwriting the other.
 *
 * **`- $2::text[]` is what makes the cap real.** `||` is a merge, so a key present in the column but
 * absent from the payload *survives* it — passing the post-eviction record alone would recompute and
 * re-drop the same mounts on every report while the column grew without bound. Naming the evicted
 * keys deletes them in the same statement, which keeps the concurrent-merge property that made `||`
 * the right operator: a whole-column overwrite would reintroduce the read-modify-write window on the
 * one path where the record is largest. An empty array is a no-op.
 *
 * `clients` keeps no versions, so the row is the whole record: a later save of the service builds
 * on it and keeps the merged value. (While it had drafts, every save rebuilt the row from its
 * latest version row and dropped a mount written here alone.)
 *
 * It skips the column's JSON Schema validator. Safe because the entry is built here from a
 * Zod-validated body; no caller-supplied shape reaches the column.
 */
const embedMergeSql = (quotedSchema: string) => `
  UPDATE ${quotedSchema}.clients
  SET embed_metadata = (COALESCE(embed_metadata, '{}'::jsonb) || $1::jsonb) - $2::text[]
  WHERE id = $3
`

/** Response body of a successful `POST /api/clients/report`. */
export interface ClientEmbedReportResponse {
  ok: true
  /** Distinct mounts stored for this service after the merge. */
  mounts: number
  /** `false` when the report repeated a recent, identical observation. */
  updated: boolean
}

/**
 * The request body, and the `ClientEmbedReportRequest` component
 * (`@/plugins/openapi/endpointSchemas`) published from it, so the documented shape cannot drift
 * from the accepted one.
 *
 * The page the embed is mounted on arrives as two fields rather than one URL: that is what the
 * shipped widget sends (sydevs/SahajAtlasWeb#159), and the split is what lets the path be checked
 * on its own. The widget strips the host page's query string and fragment before sending;
 * `parseMountKey` re-checks rather than trusting it.
 */
export const embedReportBody = z.object({
  origin: z
    .string()
    .max(MAX_MOUNT_KEY_LENGTH)
    .describe(
      'Bare origin of the host page, e.g. `https://sahajayoga.nl`. No path, query or fragment.',
    ),
  pathname: z
    .string()
    .max(MAX_MOUNT_KEY_LENGTH)
    .describe(
      'Path of the host page, e.g. `/locatelessons`. No query string or fragment — the one ' +
        'exception is a WordPress default permalink, `?p=<digits>`, which is kept because such ' +
        'sites cannot name their page any other way.',
    ),
  mode: z
    .enum(EMBED_MODES)
    .describe(
      '`iframe` when the widget is running inside a frame it did not create, ' +
        '`inline` when it rendered directly into the host document.',
    ),
  topLevel: z
    .boolean()
    .describe('Whether the widget is running in the top-level browsing context.'),
  urlWritable: z.boolean().describe('Whether the widget can write to the host page’s URL.'),
  paramPersisted: z
    .boolean()
    .describe('Whether a written URL parameter survived a reload of the host page.'),
  routing: z
    .enum(ROUTING_MODES)
    .describe('How the widget encodes its state into that URL. There is no `hash` option.'),
})

/** Human-readable refusal per {@link parseMountKey} rejection reason. */
const MOUNT_KEY_MESSAGES = {
  invalid_url: '`origin` + `pathname` must form an absolute URL.',
  unsupported_scheme: '`origin` must be http or https.',
  query_or_fragment:
    '`pathname` must carry no query string or fragment, apart from a WordPress `?p=<digits>` permalink.',
  credentials: '`origin` must not carry credentials.',
  too_long: 'The reported mount is too long.',
} as const

/**
 * Registered so the contract is written down and reachable from
 * `/api/openapi-raw.json`, but `clients` is in `ALWAYS_HIDDEN_COLLECTIONS`
 * (and in no project), so `filterSpec` marks this `x-internal` and the public
 * Scalar UI does not render it. That is the right outcome: this is the
 * first-party widget's telemetry channel, not a surface a third-party
 * integrator calls, and advertising it only invites forged reports.
 */
const openapi = {
  tags: ['Clients'],
  summary: 'Report an observed embed mount',
  description:
    'The Sahaj Atlas widget reports what it observed about the page it is ' +
    'installed on. Records accumulate keyed by **origin + pathname**, so a site ' +
    'with several embeds produces one record per mount rather than overwriting a ' +
    'single one. Requires a published client key. `url` must be origin + pathname ' +
    'only — a query string or fragment is rejected (`400`), not silently stripped, ' +
    'because the widget already strips them and a payload carrying either means it ' +
    'is misbehaving. Both the request `Origin`/`Referer` **and** the reported ' +
    '`url`’s host must be in the client’s domain (`site.domain`, or its www twin). The report is ' +
    'observation only: it decides whether a mount currently *qualifies* as ' +
    'canonical, never which mount *is* canonical — a human sets that on the ' +
    'client. Repeating a recent identical observation is answered `updated: false` ' +
    'without a write.',
  operationId: 'clientEmbedReport',
  requestBody: {
    required: true,
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/ClientEmbedReportRequest' },
      },
    },
  },
  responses: {
    '200': {
      description: 'Report accepted. `updated` is false when nothing changed.',
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/ClientEmbedReportResponse' },
        },
      },
    },
    '400': errorResponseDoc(
      'Request body failed validation, or `url` was not an absolute http(s) URL of ' +
        'origin + pathname only. `errors[0].code` is `invalid_url`, ' +
        '`unsupported_scheme`, `query_or_fragment`, `credentials`, or `too_long`.',
    ),
    '403': errorResponseDoc(
      'Caller is not an active API client, its `Origin`/`Referer` is not the ' +
        'client’s domain, or the reported `url` is on a host that is not.',
    ),
  },
} satisfies CustomEndpointDocumentation

/**
 * POST /api/clients/report
 *
 * The write path for `embedMetadata` (#633): the widget reports what it
 * observed about the page it is installed on, keyed by origin + pathname, and
 * the record accumulates one entry per mount.
 *
 * **Canonical viability is automatic; canonical *identity* is not.** A human
 * designates which discovered mount is canonical (`canonical.*` on the client);
 * these reports only decide whether that mount currently qualifies, in both
 * directions. That is what stops a canonical flip-flopping between two embeds
 * on one site, and it bounds the tampering surface — a forged report can only
 * assert viability for a mount someone already chose.
 *
 * Two origin checks, both needed:
 *
 * - **The request's** `Origin`/`Referer` must be the service's domain. `clients`
 *   is excluded from the usage plugin (`usagePlugin.ts`), so *no*
 *   `beforeOperation` hook fires on this route — the assertion is called by hand,
 *   the way the root `atlasSeo` endpoint does it.
 * - **The reported mount's host** must be the service's domain too
 *   (`siteHosts`). A client can only ever describe pages on its own site,
 *   whether or not a browser sent an `Origin` header — and a service with no
 *   domain yet reports nothing, which is what keeps a key holder from filling
 *   an unconfigured service's reports with pages of their choosing.
 *
 * Rate limiting is Cloudflare's at the edge (500/min per client+IP), as for
 * every other client route — the app has no limiter of its own.
 * On top of that the handler is free when there is nothing new to say: a repeat
 * of a recent identical observation is answered `updated: false` without a read
 * or a write. That is the path most requests take — since
 * sydevs/SahajAtlasWeb#153 the widget reports on every page load rather than
 * only on a change, which is also why the mount cap evicts rather than refuses
 * (#639): ordinary traffic reaches it, so refusing growth would make the page an
 * operator wants to nominate unreportable and therefore unpickable.
 */
export const clientEmbedReport: Endpoint = {
  path: '/report',
  method: 'post',
  custom: { openapi },
  handler: async (req) => {
    const denied = requireClientAccess(req)
    if (denied) return denied

    const parsed = await parseBody(req, embedReportBody)
    if (!parsed.ok) return parsed.response
    const { origin, pathname, ...observation } = parsed.data

    const mount = parseMountKey(`${origin}${pathname}`)
    if (!mount.ok) {
      return Response.json(
        { errors: [{ message: MOUNT_KEY_MESSAGES[mount.reason], code: mount.reason }] },
        { status: 400 },
      )
    }

    // `req.user` is the full client doc — the API-key strategy loads it, which
    // is why origin enforcement reads `site.domain` off it too. Reading
    // `embedMetadata` from there keeps the no-op path free of any query.
    const client = req.user as Client
    const hosts = siteHosts(client.site?.domain)
    if (!isHostAllowed(mount.host, hosts)) {
      req.payload.logger.warn({
        msg: 'clientEmbedReport: reported mount host is not the service’s domain',
        clientId: client.id,
        host: mount.host,
      })
      return Response.json(
        { errors: [{ message: 'This URL is not on this API client’s domain.' }] },
        { status: 403 },
      )
    }

    const { metadata, changed, evicted } = mergeEmbedReport({
      stored: client.embedMetadata,
      key: mount.key,
      observation,
      at: new Date().toISOString(),
    })

    if (changed) {
      if (evicted.length > 0) {
        req.payload.logger.warn({
          msg: 'clientEmbedReport: mount cap reached, evicted least-recently-seen mounts',
          clientId: client.id,
          evicted: evicted.length,
        })
      }
      const pool = getPgPool(req)
      if (!pool) {
        reportHandlerFailure({
          extra: { clientId: client.id },
          handler: 'clients/report',
          logger: req.payload.logger,
          message: 'clientEmbedReport: Postgres pool unavailable; report dropped',
          status: 500,
        })
        return errorResponse('Could not record this report.', 500)
      }

      // The merged record and the keys it dropped, as separate arguments: the
      // record can only add or overwrite keys, so eviction has to be named.
      await pool.query(embedMergeSql(quotedDbSchema(req)), [
        JSON.stringify(metadata),
        evicted,
        client.id,
      ])
    }

    const body: ClientEmbedReportResponse = {
      ok: true,
      mounts: Object.keys(metadata).length,
      updated: changed,
    }
    return Response.json(body)
  },
}
