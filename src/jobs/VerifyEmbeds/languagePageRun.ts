import type { PayloadRequest } from 'payload'

import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import { languagePageCandidates } from '@/lib/clients/mapPages'
import type { RoutingProbeResult, VerificationResult } from '@/lib/clients/verification'
import { CANONICAL_FAILURE_LIMIT } from '@/lib/clients/verification'
import type { Client, ClientLanguagePages } from '@/payload-types'
import { getPgPool, quotedDbSchema } from '@/plugins/usage'

/**
 * Check a service's map pages beside its setup page, and store what each page's own marker said
 * (sydevs/SahajAtlasWeb#667), for every service the nightly job verifies.
 *
 * ⚠ **Not on a press of Check.** Each page costs one to three renders, and the Check already
 * spends three against Cloudflare's 100-second origin limit (`docs/rules/clients.md`), so a new
 * page in another language counts from the next night.
 *
 * ⚠ **Raw SQL, for the reason `persistVerification` gives.** The column has one writer shape —
 * `nextLanguagePages`'s own output — so skipping its validator is safe. No condition on the
 * stored value: two passes that race both loaded the same pages, and the later one saw them later.
 */
export async function verifyLanguagePages(args: {
  req: PayloadRequest
  client: Pick<Client, 'id' | 'canonical' | 'embedMetadata' | 'language' | 'site'>
  now: Date
  verify: (mount: string) => Promise<VerificationResult>
  probe: (mount: string) => Promise<RoutingProbeResult>
}): Promise<ClientLanguagePages | null> {
  const { req, client, now, verify, probe } = args
  const current = client.canonical?.pages ?? null
  const candidates = languagePageCandidates({
    ...client,
    embedMetadata: client.embedMetadata as EmbedMetadata | null | undefined,
  })
  if (candidates.length === 0 && Object.keys(current ?? {}).length === 0) return null

  const checks: LanguagePageCheck[] = []
  for (const key of candidates) {
    const result = await verify(key)
    let pathServed: boolean | undefined
    if (result.status === 'verified' && typeof result.embed.base === 'string') {
      const probed = await probe(key)
      pathServed = probed.status === 'inconclusive' ? undefined : probed.status === 'positive'
    }
    checks.push({ key, result, pathServed })
  }

  const pages = nextLanguagePages({ current, checks, now })

  const pool = getPgPool(req)
  if (!pool) throw new Error('verifyLanguagePages: Postgres pool unavailable')
  await pool.query(
    `UPDATE ${quotedDbSchema(req)}.clients SET canonical_pages = $1::jsonb WHERE id = $2`,
    [JSON.stringify(pages), client.id],
  )
  return pages
}

/** What one pass learned about one candidate page. */
export interface LanguagePageCheck {
  key: string
  result: VerificationResult
  /** Whether the host serves the page's subtree: asked only of a page that path-routes, and `undefined` when the probe could not tell. */
  pathServed?: boolean
}

/**
 * Fold one pass over a service's candidate pages into the stored list.
 *
 * - **verified** — stored from what the page's marker attests, never from its report. A page
 *   whose marker names no language (a widget older than #667) cannot be placed, and is dropped. `verifiedAt` is kept across passes, since the first page
 *   verified in a language is the one that counts until the maintainer picks.
 * - **failed** — counted; at {@link CANONICAL_FAILURE_LIMIT} the page stops counting.
 * - **inconclusive** — nothing changes.
 *
 * A page that is no longer a candidate is dropped, so the list follows what the site reports.
 */
export function nextLanguagePages(args: {
  current: ClientLanguagePages | null | undefined
  checks: LanguagePageCheck[]
  now: Date
}): ClientLanguagePages {
  const { current, checks, now } = args
  const at = now.toISOString()
  const next: ClientLanguagePages = {}

  for (const { key, result, pathServed } of checks) {
    const previous = current?.[key]

    if (result.status === 'inconclusive') {
      if (previous) next[key] = previous
      continue
    }

    if (result.status === 'failed') {
      if (!previous) continue
      const failureCount = (previous.failureCount ?? 0) + 1
      next[key] = {
        ...previous,
        checkedAt: at,
        failureCount,
        ...(failureCount >= CANONICAL_FAILURE_LIMIT && { verifiedAt: null }),
      }
      continue
    }

    const { locale, base, home } = result.embed
    if (typeof locale !== 'string') continue
    next[key] = {
      locale,
      // An unanswered probe keeps the shape the page already had, as the primary page's ladder does.
      routing:
        typeof base !== 'string'
          ? 'query'
          : pathServed === undefined
            ? (previous?.routing ?? 'query')
            : pathServed
              ? 'path'
              : 'query',
      base: base ?? null,
      home: home ?? null,
      verifiedAt: previous?.verifiedAt && previous.locale === locale ? previous.verifiedAt : at,
      checkedAt: at,
      failureCount: 0,
    }
  }
  return next
}
