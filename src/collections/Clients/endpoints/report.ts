import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

import { homeRouteSchema, pageBaseSchema, ROUTING_MODES } from '@/lib/clients/canonical'
import {
  EMBED_MODES,
  MAX_MOUNT_KEY_LENGTH,
  MAX_NOMINATED_PAGES,
  mergeEmbedReport,
  mergeNominations,
  parseMountKey,
} from '@/lib/clients/embedMetadata'
import { siteHosts } from '@/lib/clients/site'
import { errorResponse, parseBody, requireClientAccess } from '@/lib/endpoints'
import { LOCALE_CODES } from '@/lib/locales'
import { errorResponseDoc, refResponse } from '@/lib/openapi/operations'
import type { Client } from '@/payload-types'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'
import { getPgPool, isHostAllowed, quotedDbSchema } from '@/plugins/usage'

/**
 * Merge one mount into `embed_metadata`, and the pages it named into `nominated_pages`, as a
 * single atomic statement.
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
 * **Both columns move in the one statement**, each half built the same way, because one report
 * decides both: a page the widget runs on and the translations that page names arrive together,
 * and two statements would be two chances to land half a report. A half with nothing to say is
 * passed an empty object and an empty key array, which merges and deletes nothing.
 *
 * It skips the columns' JSON Schema validators. Safe because every entry is built here from a
 * Zod-validated body; no caller-supplied shape reaches either column.
 */
const embedMergeSql = (quotedSchema: string) => `
  UPDATE ${quotedSchema}.clients
  SET embed_metadata = (COALESCE(embed_metadata, '{}'::jsonb) || $1::jsonb) - $2::text[],
      nominated_pages = (COALESCE(nominated_pages, '{}'::jsonb) || $3::jsonb) - $4::text[]
  WHERE id = $5
`

/** Response body of a successful `POST /api/clients/report`. */
interface ClientEmbedReportResponse {
  ok: true
  /** Distinct mounts stored for this service after the merge. */
  mounts: number
  /**
   * `false` when the report repeated a recent, identical observation **and** named no page the
   * store did not already hold. A translation named on a page whose own observation has not
   * changed is still news, so either half can make this true.
   */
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
  locale: z
    .enum(LOCALE_CODES)
    .optional()
    // A malformed optional value is dropped, never the whole report: the mount is still worth knowing.
    .catch(undefined)
    .describe('The locale the widget runs in on this page, a SahajCloud locale code (`pt-BR`).'),
  base: pageBaseSchema
    .nullable()
    .optional()
    .catch(undefined)
    .describe(
      "The path router's prefix — the page itself, with no trailing slash (`''` at the site root). " +
        '`null` when the widget is not path-routing.',
    ),
  home: homeRouteSchema
    .nullable()
    .optional()
    .catch(undefined)
    .describe("The embed's home view as its script names it; `null` when it names none."),
  alternates: z
    .array(
      z
        .object({
          locale: z
            .enum(LOCALE_CODES)
            .describe('A SahajCloud locale code (`pt-BR`) — the language that page is in.'),
          origin: z
            .string()
            .max(MAX_MOUNT_KEY_LENGTH)
            .describe('Bare origin of the named page. No path, query or fragment.'),
          pathname: z
            .string()
            .max(MAX_MOUNT_KEY_LENGTH)
            .describe('Path of the named page, spelled as `pathname` above is.'),
        })
        // A junk entry is dropped, never the whole report — the precedent `locale`,
        // `base` and `home` set above. The host page's `<link>` rows are nobody's
        // contract, and the mount is worth storing whatever they say.
        .nullable()
        .catch(null),
    )
    .max(MAX_NOMINATED_PAGES)
    .optional()
    .catch(undefined)
    .describe(
      'Other pages this page names as translations of itself, each on this service’s own ' +
        'domain. Stored as pending map pages and checked on a later nightly pass; until one ' +
        'has loaded the page, a named page yields no canonical, alternate or sitemap row. ' +
        'A list longer than the cap is ignored, and so is any entry off the domain.',
    ),
})

/**
 * How many pages one report named that nothing stored.
 *
 * The per-entry refusals are the difference the handler's own pass left. A list
 * {@link embedReportBody} refused **whole** — past the cap, or not a list at all —
 * is counted from the body instead, because `.catch(undefined)` on the field erases
 * it into "named nothing": a widget capping at a different number than ours would
 * otherwise disable nominations with nothing logged anywhere.
 */
function countRefusedNominations(sent: unknown, accepted: unknown[] | undefined, kept: number) {
  if (accepted !== undefined) return accepted.length - kept
  if (sent === undefined || sent === null) return 0
  return Array.isArray(sent) ? sent.length : 1
}

/** Human-readable refusal per {@link parseMountKey} rejection reason. */
const MOUNT_KEY_MESSAGES = {
  invalid_url: '`origin` + `pathname` must form an absolute URL.',
  unsupported_scheme: '`origin` must be http or https.',
  query_or_fragment:
    '`pathname` must carry no query string or fragment, apart from a WordPress `?p=<digits>` permalink.',
  credentials: '`origin` must not carry credentials.',
  too_long: 'The reported mount is too long.',
} as const

/** Declared internal: the widget's own telemetry channel, not an integrator surface (`docs/rules/openapi.md`). */
const openapi = {
  tags: ['Services'],
  'x-internal': true,
  summary: 'Report an embed',
  description:
    'Used by the Sahaj Atlas widget to tell the CMS which page it is embedded on, one ' +
    'record per `origin` and `pathname`, and which other pages that page names as its own ' +
    "translations (`alternates`). Every page named, and the request's origin, must be on " +
    "the client's domain.",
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
    '200': refResponse(
      'ClientEmbedReportResponse',
      'Report accepted. `updated` is false when nothing changed.',
    ),
    '400': errorResponseDoc('Invalid body or page address. `errors[0].code` gives the reason.'),
    '403': errorResponseDoc(
      'Not an active API client, or the request or the page is not on the client’s domain.',
    ),
  },
} satisfies CustomEndpointDocumentation & { 'x-internal'?: boolean }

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
 * of a recent identical observation that names no unknown page is answered
 * `updated: false` without a read or a write. That is the path most requests
 * take — since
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
    const { origin, pathname, alternates, ...observation } = parsed.data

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

    const at = new Date().toISOString()
    const { metadata, changed, evicted } = mergeEmbedReport({
      stored: client.embedMetadata,
      key: mount.key,
      observation,
      at,
    })

    // The same two refusals the mount itself earns, per named page — a key holder
    // can still only ever name pages on the service's own domain, so a nomination
    // widens no trust boundary. A refused entry is dropped rather than fatal: the
    // mount is worth storing whatever the host page's `<link>` rows say.
    const named = (alternates ?? []).flatMap((entry) => {
      if (!entry) return []
      const page = parseMountKey(`${entry.origin}${entry.pathname}`)
      return page.ok && isHostAllowed(page.host, hosts)
        ? [{ key: page.key, locale: entry.locale }]
        : []
    })
    const refused = countRefusedNominations(
      (parsed.raw as { alternates?: unknown } | null)?.alternates,
      alternates,
      named.length,
    )

    const nominations = mergeNominations({ stored: client.nominatedPages, entries: named, at })

    // Either half is news. A translation named on a page whose own observation has
    // not changed would otherwise never be stored, because this is the path almost
    // every report takes.
    if (changed || nominations.changed) {
      // Inside the write, never beside the parse: a host page whose `<link>` rows
      // point off-domain would otherwise log one line per page view, for ever.
      if (evicted.length + nominations.evicted.length + refused > 0) {
        req.payload.logger.warn({
          msg: 'clientEmbedReport: dropped entries this report could not keep',
          clientId: client.id,
          // At the cap the least-recently-seen or -named go, so which 50 and which
          // 20 are held follows what is live rather than what arrived first.
          evictedMounts: evicted.length,
          evictedNominations: nominations.evicted.length,
          // Named pages off the domain, unaddressable, in no SahajCloud locale —
          // or a whole list this report sent and the schema refused.
          refusedNominations: refused,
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

      // Each merged record and the keys it dropped, as separate arguments: a record
      // can only add or overwrite keys, so eviction has to be named.
      //
      // ⚠ **A half with nothing to say passes `{}`, not its stored value.** Writing
      // the snapshot back would merge a copy read at authentication time over
      // whatever landed since: a mount a concurrent report evicted comes back, and
      // a newer `lastSeen` is overwritten with the older one. Either half can now
      // make this statement run, so the quiet half must say nothing.
      await pool.query(embedMergeSql(quotedDbSchema(req)), [
        changed ? JSON.stringify(metadata) : '{}',
        evicted,
        nominations.changed ? JSON.stringify(nominations.pages) : '{}',
        nominations.evicted,
        client.id,
      ])
    }

    const body: ClientEmbedReportResponse = {
      ok: true,
      mounts: Object.keys(metadata).length,
      updated: changed || nominations.changed,
    }
    return Response.json(body)
  },
}
