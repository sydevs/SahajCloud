import type { PayloadRequest } from 'payload'

import { parseAtlasRoute } from '@/endpoints/atlas/seo/atlasRoute'
import { resolveAtlasSeo } from '@/endpoints/atlas/seo/resolve'
import { resolveAtlasSitemap } from '@/endpoints/atlas/sitemap/resolve'
import { WORLD_ROUTE } from '@/lib/atlas/canonicalUrl'
import { asksInSiteLanguage, hasSearchListings, primaryPageUrl } from '@/lib/clients/site'
import type {
  MapPageRecord,
  RoutingProbeResult,
  SeoCheckResult,
  VerificationResult,
  VerifiedEmbed,
} from '@/lib/clients/verification'
import {
  nextRoutingProbeState,
  nextSeoCheckState,
  nextVerificationState,
} from '@/lib/clients/verification'
import type { Client } from '@/payload-types'

import { runSeoChecks } from './seoChecks'
import { probeForOutcome } from './verifyEmbed'

/**
 * The verification pass the `VerifyEmbeds` job and `POST
 * /api/clients/:id/verify-embed` share (#1055). The pure folds live in
 * `@/lib/clients/verification`, the observations in `./verifyEmbed` and
 * `./seoChecks`.
 *
 * ⚠ **An SEO failure sends no mail.** The stored snapshot is the record, and the
 * open-items digest reads it: a service's managers see it under "Your websites",
 * an admin in their own list (`@/lib/atlasOverview/openItems`).
 */

/**
 * Resolve and run the SEO checks, as one client.
 *
 * ⚠ **The resolvers are driven on a request authenticated as the client being
 * checked, not as whoever started the run.** The atlas root's answer depends on
 * who asked (#739), and the reads are `overrideAccess: false` on purpose — the
 * page is compared against the client's published-only view, which is what a
 * crawler was served. A manager or a job running as nobody reaches no `clients`
 * read at all (`tests/int/client-canonical.int.spec.ts`).
 *
 * The client goes on a **copy** of the request, so nothing repoints the
 * caller's own, while `context` — and its region-tree and locale memos — is
 * still shared by reference.
 */
async function runSeoChecksForClient(args: {
  req: PayloadRequest
  clientId: number
  verified: VerifiedEmbed
  /** `Clients.language`, for a page that declares no language of its own. */
  language?: string | null
  /** The host asks the CMS in `language` whatever its page says (`asksInSiteLanguage`). */
  asksInLanguage: boolean
}): Promise<SeoCheckResult[]> {
  const { req, clientId, verified, language } = args

  const client = await req.payload.findByID({
    collection: 'clients',
    id: clientId,
    depth: 0,
    overrideAccess: true,
  })
  // ⚠ **No headers.** The admin panel's own `Origin` would reach
  // `assertClientOriginAllowed`, which fires for any `clients` user, so every
  // correctly configured client's reads threw 403 before the verification write.
  // These reads *are* server-to-server, and with no headers the rule stands down.
  //
  // A context of its own, too: the job runs many services on one `req`, and its
  // own writes change the ownership a shared memo would still be holding.
  const auditReq = {
    ...req,
    context: {},
    headers: new Headers(),
    user: { ...client, collection: 'clients' },
  } as unknown as PayloadRequest

  return runSeoChecks({
    verified,
    siteLanguage: language,
    asksInSiteLanguage: args.asksInLanguage,
    resolvers: {
      resolveSeo: async (route, locale) => {
        const target = parseAtlasRoute(route)
        return target ? resolveAtlasSeo({ req: auditReq, target, locale }) : null
      },
      // The checked page's own rows: the other languages are other pages, on other checks.
      resolveSitemap: async () => {
        const { urls, mainLocale } = await resolveAtlasSitemap({ req: auditReq, clientId })
        return urls.filter((url) => url.locale === mainLocale && url.route !== WORLD_ROUTE)
      },
    },
  })
}

/**
 * Verify one map page, probe its routing, and run the SEO checks, folded into
 * one record, so a button press and a scheduled run spend the same renders and
 * fold identically — and so every page climbs one ladder (#1396). Persistence,
 * counters and `disable` stay with each caller.
 *
 * The SEO checks run beside the probe, which they do not depend on, and only
 * where they can say something: the page is the service's atlas address, the
 * track can have search listings, and this pass learned enough. So a page in
 * another language never produces one, and its caller needs no rule of its own
 * saying so.
 * ⚠ **A throw there keeps the previous snapshot** rather than costing the
 * verification write — the checks read a stranger's page.
 */
export async function verifyMount(args: {
  req: PayloadRequest
  client: Pick<Client, 'canonical' | 'id' | 'language' | 'site'>
  current: MapPageRecord | null
  mount: string
  now: Date
  verify: (mount: string) => Promise<VerificationResult>
  probe: (mount: string) => Promise<RoutingProbeResult>
  /** `false` for a press of Check, whose failure is no strike (`nextVerificationState`). */
  countsStrikes: boolean
}) {
  const { req, client, current, mount, now, verify, probe, countsStrikes } = args
  // The one test of which page this is, read from the key rather than from the snapshot inside
  // it: the region, the watermark and the search checks are the atlas address's alone.
  const atlasAddress = mount === primaryPageUrl(client.site)

  const outcome = await verify(mount)
  const transition = nextVerificationState({
    current,
    result: outcome,
    now,
    countsStrikes,
    // A release is the region's, so only the page that holds it can lose one.
    owned: atlasAddress && Boolean(client.canonical?.owned),
  })
  const verified = transition.record.verified

  // A scheduled pass asks only of a page it found, so an outage cannot report four failing
  // checks. A press has already proved the widget, so an inconclusive render still has a page
  // worth checking.
  const learnedEnough = countsStrikes ? outcome.status === 'verified' : outcome.status !== 'failed'
  const checkSeo =
    verified && atlasAddress && learnedEnough && hasSearchListings(client.site?.track)

  // ⚠ **A page that does not path-route is never probed**, which is two renders saved per page
  // per night: the probe asks whether the host serves the subtree under a `base`, and a page
  // whose marker names none has no subtree to ask about.
  const probeWorthIt =
    outcome.status !== 'verified' || atlasAddress || typeof outcome.embed.base === 'string'

  const [probeResult, seo] = await Promise.all([
    probeWorthIt
      ? probeForOutcome(mount, outcome, probe)
      : Promise.resolve<RoutingProbeResult>({ status: 'inconclusive', detail: 'no base' }),
    checkSeo
      ? runSeoChecksForClient({
          req,
          clientId: client.id,
          verified,
          language: client.language,
          asksInLanguage: asksInSiteLanguage(client.site?.track),
        }).catch((error: unknown) => {
          req.payload.logger.error({
            msg: 'verifyMount: the SEO checks failed; keeping the previous snapshot',
            clientId: client.id,
            error: error instanceof Error ? error.message : String(error),
          })
          return null
        })
      : null,
  ])

  // The routing verdict folds into the same object, so one owner is still one
  // write. It never touches `failureCount`, and so can never reach `disable`.
  const probed = nextRoutingProbeState({
    current: transition.record,
    result: probeResult,
    now,
  })

  const record = seo ? nextSeoCheckState({ current: probed, results: seo, now }) : probed
  return { outcome, transition, probeResult, record, seo: seo ?? [] }
}
