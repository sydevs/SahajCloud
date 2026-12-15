import type { Payload, PayloadRequest, TaskConfig } from 'payload'

import { APIError } from 'payload'

import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import { languagePageCandidates } from '@/lib/clients/mapPages'
import { primaryPageUrl } from '@/lib/clients/site'
import type {
  MapPageRecord,
  RoutingProbeResult,
  VerificationResult,
} from '@/lib/clients/verification'
import type { RenderDeps } from '@/lib/embedVerification/browserRendering'
import { persistMapPage, pruneMapPages } from '@/lib/embedVerification/persistMapPage'
import { verifyMount } from '@/lib/embedVerification/seoCheckRun'
import { probeRouting, verifyEmbed } from '@/lib/embedVerification/verifyEmbed'
import type { Client, TaskVerifyEmbeds } from '@/payload-types'
import { getPgPool } from '@/plugins/usage'

/**
 * Re-verify the embeds that canonical URLs are built from (#633 follow-up).
 *
 * Only a mount the CMS has loaded *itself* and found the widget on may yield a canonical URL, and
 * that fact goes stale: sites are redesigned, pages move, plugins get deactivated. This walks the
 * services that own canonical URLs, re-renders each page the map runs on, and after three
 * consecutive definitive failures on the atlas address switches the ownership off.
 *
 * ⚠ **It sends no mail** (#1055). A miss is an open item from the first one —
 * "Map not found", read off `failureCount` and `releasedAt` by
 * `@/lib/atlasOverview/openItems` — in the service managers' "Your websites"
 * digest and an admin's list.
 *
 * Four properties worth preserving if this is edited:
 *
 * - **Only `enabled` services are checked.** The work is bounded by the number of canonical
 *   *owners* (at most one per region), not by the client count, so it stays small as the client
 *   base grows.
 * - **`inconclusive` changes nothing.** Our token lapsing or a bot challenge is not evidence about
 *   their embed; it advances the watermark by an hour and leaves the counter and last-good snapshot
 *   alone. `nextVerificationState` owns that rule.
 * - **The routing probe never reaches `disable`.** It carries its own counter and its own limit
 *   (#644). A routing negative means the embed is present and publishing in `?atlas=` shape, not
 *   that it is gone, so sharing the failure budget would take a working canonical out of service.
 * - **Every page climbs the same ladder, and each is written on its own key** (#1396).
 *   `persistMapPage` is conditional on the record the fold was computed from, so the Check endpoint
 *   writing the atlas address cannot discard this run's other languages, nor they its verdict.
 *   Only the atlas address's pass carries the watermark, `disable` and the search checks.
 */

/**
 * A due service, as narrowed by the `select` below.
 *
 * Not `Client` — a selected read returns only what it asked for, and typing it as the full document
 * would let a later edit reach for a field this query never fetched.
 */
type DueClient = Pick<Client, 'id' | 'canonical' | 'site' | 'language' | 'embedMetadata'>

/** The task's output, off its `outputSchema` below. */
type VerifyResult = TaskVerifyEmbeds['output']

/**
 * Services due for a check.
 *
 * Every active service with a primary page, not only the ones that own their region: a page
 * that is not running the atlas is worth knowing about whatever it owns. One indexed watermark,
 * the same shape `ExpireEvents` uses against `nextCheckAt`. A service that has never been checked has a null watermark, so it is picked up by
 * the `exists: false` arm rather than waiting for a backfill.
 */
async function dueClients(payload: Payload, req: PayloadRequest, now: Date): Promise<DueClient[]> {
  const { docs } = await payload.find({
    collection: 'clients',
    where: {
      and: [
        { enabled: { equals: true } },
        { 'site.domain': { exists: true } },
        { 'site.page': { exists: true } },
        {
          or: [
            { 'canonical.nextVerifyAt': { less_than_equal: now.toISOString() } },
            { 'canonical.nextVerifyAt': { exists: false } },
          ],
        },
      ],
    },
    depth: 0,
    select: {
      canonical: true,
      site: true,
      // The SEO checks resolve expectations in it.
      language: true,
      // The pages in other languages are found among the reports.
      embedMetadata: true,
    },
    pagination: false,
    overrideAccess: true,
    req,
  })
  return docs
}

/**
 * Give a recovered site back the region its misses released. Once the page is
 * found again its open item is gone, so nothing would prompt anyone to do this.
 * The ownership hook refuses if another site has taken the region meanwhile,
 * and that is an answer: the region stays with it.
 */
async function reclaimRegion(payload: Payload, id: number): Promise<void> {
  try {
    await payload.update({
      collection: 'clients',
      id,
      data: { canonical: { owned: true } },
      overrideAccess: true,
    })
  } catch (error) {
    if (!(error instanceof APIError)) throw error
    payload.logger.info({ msg: 'VerifyEmbeds: recovered service did not reclaim', clientId: id })
  }
}

/** Injectable so tests can drive the ladder without a browser or a Cloudflare account. */
export interface VerifyEmbedsDeps extends RenderDeps {
  verify?: (mountKey: string) => Promise<VerificationResult>
  probe?: (mountKey: string) => Promise<RoutingProbeResult>
}

export async function runVerifyEmbeds(args: {
  payload: Payload
  req: PayloadRequest
  now?: Date
  deps?: VerifyEmbedsDeps
}): Promise<VerifyResult> {
  const { payload, req, now = new Date(), deps = {} } = args
  const verify = deps.verify ?? ((mount: string) => verifyEmbed(mount, deps))
  const probe = deps.probe ?? ((mount: string) => probeRouting(mount, deps))

  const result: VerifyResult = {
    processed: 0,
    verified: 0,
    failed: 0,
    inconclusive: 0,
    disabled: 0,
    pathPromoted: 0,
    pathDemoted: 0,
    seoFailing: 0,
  }

  if (!getPgPool(req)) {
    payload.logger.error({ msg: 'VerifyEmbeds: Postgres pool unavailable; skipping run' })
    return result
  }

  for (const client of await dueClients(payload, req, now)) {
    const setupKey = primaryPageUrl(client.site)
    if (!setupKey) continue

    result.processed++
    const stored = client.canonical?.pages ?? {}
    const current = stored[setupKey] ?? null
    const { outcome, transition, probeResult, record, seo } = await verifyMount({
      req,
      client,
      current,
      mount: setupKey,
      now,
      verify,
      probe,
      // Only where the mount verified on this pass: a site that is down would
      // report four failures caused by the outage.
      runSeo: (result) => result.status === 'verified',
      countsStrikes: true,
    })

    let written = false
    try {
      written = await persistMapPage({
        req,
        clientId: client.id,
        key: setupKey,
        expect: current,
        record,
        nextVerifyAt: transition.nextVerifyAt,
        disable: transition.disable,
      })
    } catch (error) {
      payload.logger.error({
        msg: 'VerifyEmbeds: could not persist a verification outcome',
        clientId: client.id,
        error: error instanceof Error ? error.message : String(error),
      })
      continue
    }
    // A press of Check wrote its own verdict while this render ran, and that
    // one looked at the page later. Nothing below describes this page any more.
    if (!written) {
      payload.logger.info({
        msg: 'VerifyEmbeds: a Check landed during this render; keeping its verdict',
        clientId: client.id,
      })
      continue
    }
    // Counted here, with every other outcome counter below: a verdict the write
    // discarded is not this run's, and the press that won counts its own.
    result[outcome.status]++

    // The map is back: the region returns to it, as a press of Check would do.
    if (outcome.status === 'verified' && current?.releasedAt) {
      await reclaimRegion(payload, client.id)
    }

    // No mail: the open-items digest reads the snapshot just written.
    if (seo.some((check) => check.status === 'fail')) result.seoFailing++

    // Counted after the write, not before: an owner whose row could not be
    // persisted has not changed its verdict, whatever the fold said.
    // Compared across this job's own raw UPDATE, so neither side has been read
    // back through Payload and the `canonical.routing` default is applied here.
    const before = current?.routingProbe?.verdict ?? 'query'
    const after = record.routingProbe?.verdict ?? 'query'
    if (before !== after) {
      result[after === 'path' ? 'pathPromoted' : 'pathDemoted']++
      payload.logger.info({
        msg: 'VerifyEmbeds: canonical routing verdict changed',
        clientId: client.id,
        mount: setupKey,
        from: before,
        to: after,
        // The stored verdict keeps no reason — the log is the only place an
        // operator can see *why* their URLs changed shape.
        reason: probeResult.detail,
      })
    }

    // The site's pages in its other languages, each loaded as the atlas address was. A failure
    // here is logged and costs that page's outcome nothing (sydevs/SahajAtlasWeb#667).
    try {
      await verifyLanguagePages({ req, client, setupKey, now, verify, probe })
    } catch (error) {
      payload.logger.error({
        msg: 'VerifyEmbeds: could not check the pages in other languages',
        clientId: client.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }

    // Every service is checked, but only an owner has anything to lose: the
    // write clears `owned` either way, and only a cleared one is news.
    if (transition.released) {
      result.disabled++
      payload.logger.warn({
        msg: 'VerifyEmbeds: region ownership released after repeated failures',
        clientId: client.id,
        mount: setupKey,
      })
    }
  }

  return result
}

/**
 * Check the service's map pages beside its atlas address, and store what each page's own marker
 * said (sydevs/SahajAtlasWeb#667).
 *
 * ⚠ **Not on a press of Check.** Each page costs one to three renders, and the Check already
 * spends three against Cloudflare's 100-second origin limit (`docs/rules/clients.md`), so a new
 * page in another language counts from the next night.
 *
 * The record of a page that is no longer a candidate is pruned, so the list follows what the site
 * reports — never the atlas address's, which is no candidate and owns the region.
 */
async function verifyLanguagePages(args: {
  req: PayloadRequest
  client: Pick<Client, 'id' | 'canonical' | 'embedMetadata' | 'language' | 'site'>
  setupKey: string
  now: Date
  verify: (mount: string) => Promise<VerificationResult>
  probe: (mount: string) => Promise<RoutingProbeResult>
}): Promise<void> {
  const { req, client, setupKey, now, verify, probe } = args
  const stored = client.canonical?.pages ?? {}
  const candidates = languagePageCandidates({
    ...client,
    embedMetadata: client.embedMetadata as EmbedMetadata | null | undefined,
  })

  for (const key of candidates) {
    const current: MapPageRecord | null = stored[key] ?? null
    const { record } = await verifyMount({
      req,
      client,
      current,
      mount: key,
      now,
      verify,
      probe,
      // The same predicate the atlas address's pass carries: `verifyMount` is what knows the
      // search checks are that page's alone.
      runSeo: (result) => result.status === 'verified',
      countsStrikes: true,
    })
    const written = await persistMapPage({
      req,
      clientId: client.id,
      key,
      expect: current,
      record,
      // Only the atlas address's pass moves the watermark, and only its ladder disables.
      disable: false,
    })
    if (!written) {
      req.payload.logger.info({
        msg: 'VerifyEmbeds: another writer reached this map page first; keeping its verdict',
        clientId: client.id,
        mount: key,
      })
    }
  }

  const keep = new Set([setupKey, ...candidates])
  await pruneMapPages({
    req,
    clientId: client.id,
    stale: Object.keys(stored).filter((key) => !keep.has(key)),
  })
}

export const VerifyEmbeds: TaskConfig<'verifyEmbeds'> = {
  slug: 'verifyEmbeds',
  label: 'Verify Canonical Embeds',
  retries: 1,
  concurrency: {
    key: () => 'verifyEmbeds',
    exclusive: true,
  },
  outputSchema: [
    { name: 'processed', type: 'number', required: true },
    { name: 'verified', type: 'number', required: true },
    { name: 'failed', type: 'number', required: true },
    { name: 'inconclusive', type: 'number', required: true },
    { name: 'disabled', type: 'number', required: true },
    { name: 'pathPromoted', type: 'number', required: true },
    { name: 'pathDemoted', type: 'number', required: true },
    // ⚠ Services whose pages stopped publishing our metadata. Counted apart from
    // `failed`, never added to it: the embed is present and publishing, and
    // `failed` would read as ownership at risk.
    { name: 'seoFailing', type: 'number', required: true },
  ],
  schedule: [{ cron: '0 3 * * *', queue: 'nightly' }],
  handler: async ({ req }) => {
    const output = await runVerifyEmbeds({ payload: req.payload, req })
    return { output }
  },
}
