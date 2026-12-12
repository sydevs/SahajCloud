import type { PayloadRequest } from 'payload'

import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { LanguagePageCheck } from '@/lib/clients/languagePages'
import { languagePageCandidates, nextLanguagePages } from '@/lib/clients/languagePages'
import type { RoutingProbeResult, VerificationResult } from '@/lib/clients/verification'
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
    embedMetadata: client.embedMetadata as EmbedMetadata | null | undefined,
    pages: current,
    choices: client.site?.languagePages,
    site: client.site,
    primaryLanguage: client.language,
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
