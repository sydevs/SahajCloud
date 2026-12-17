/**
 * The contract between a Railway preview, the Cloudflare Worker in front of it, and the
 * scripts that create, sweep and reach its address. Spelled once for seven consumers:
 * `src/middleware.ts`, `src/lib/utilities/serverUrl.ts`, `src/plugins/previewAdmin`,
 * `preview-proxy/index.ts`, `next.config.ts`, `scripts/preview-domain.ts`, `seeds/run.ts`.
 *
 * Pure, with no imports: `src/middleware.ts`'s bundle must stay free of `serverEnv` and Payload,
 * and the Worker, `next.config.ts` and `playwright.config.ts` read it from outside this app.
 *
 * ⚠ **Not the live-preview secret.** `@/lib/utilities/previewSecret` and
 * `x-sahajcloud-preview-secret` are the unrelated Lexical draft-preview credential.
 */

/**
 * Proof that a request arrived through the Worker rather than straight at the
 * Railway host.
 *
 * ⚠ **Not an identity.** Cloudflare Access settled who the caller is before the Worker
 * ran; this only says the hop happened. The Railway host carries the same `Host` on the
 * Worker's own subrequest, so nothing else can tell the two apart.
 *
 * ⚠ **The value is compared, never merely counted.** The header's name is in a
 * public repository, so a gate that asked whether the header was *present*
 * would be opened by anyone who read this file.
 */
export const PREVIEW_PROXY_SECRET_HEADER = 'x-sahajcloud-preview-proxy'

/** The zone every per-PR preview address is created under. */
const PREVIEW_DOMAIN_SUFFIX = 'cloud-preview.sydevelopers.com'

/**
 * The admin account every preview provisions, spelled once.
 *
 * ⚠ **It is not a credential** (#1081): a preview is reachable only behind Cloudflare
 * Access and the gate above, so who may ask is settled before the request arrives.
 *
 * Payload's `email` field lowercases and trims on write, so any other spelling finds no row.
 */
// ⚠ It is also the support account (`CONTACT_EMAIL`'s default), so a reviewer
// signed in as it can try support impersonation on fixture managers
// (`src/plugins/login/impersonation`). Spelled rather than imported, because this
// file has no imports; `tests/unit/e2e-preview-constants.spec.ts` pins the two.
export const PREVIEW_ADMIN_ADDRESS = 'contact@sydevelopers.com'

/** One pull request's label, which is both its hostname's first part and its KV key. */
const previewLabel = (pr: number | string): string => `pr-${pr}`

/**
 * The fixed address for one pull request, known the moment the PR exists.
 * A Workers Custom Domain is created at this hostname on the first push and
 * deleted by the daily sweep a day after the PR closes.
 */
export const previewHostname = (pr: number | string): string =>
  `${previewLabel(pr)}.${PREVIEW_DOMAIN_SUFFIX}`

/** The same address as an origin. */
export const previewOrigin = (pr: number | string): string => `https://${previewHostname(pr)}`

/** The KV key mapping one PR to the Railway host CI discovered. */
export const previewHostKey = previewLabel

/**
 * The one path a Railway preview serves without the Worker's header, and then
 * only for a `GET` or a `HEAD`.
 *
 * ⚠ **Its consumer is CI's discovery poll**, which must reach the Railway host before
 * the fixed address answers for this push — `scripts/get-railway-preview-url.ts` reads the
 * served commit there, with no credential. Railway's own healthcheck needs no exemption:
 * it reaches the container directly, not this deployment's public host.
 *
 * ⚠ **Compared exactly, never by prefix, and never for a write.** This is the gate's only
 * hole; a prefix test would widen it to every `/api/health/<anything>` Payload catches.
 */
export const PREVIEW_HEALTH_PATH = '/api/health'

/**
 * The pull-request number a **fixed** address belongs to, read off the leftmost
 * label. Any other hostname is not one of ours.
 *
 * The Worker answers on it, and the sweep decides which Custom Domains are ours
 * by it. Both used to spell the parse themselves, and neither copy checked the
 * suffix — so a change to the address shape would have stopped the Worker
 * routing while the sweep kept matching, or left the sweep silently matching
 * nothing while the zone's 100-domain ceiling filled up.
 */
export const previewNumberFromProxyHost = (host: string | undefined | null): null | string => {
  if (!host || !host.endsWith(`.${PREVIEW_DOMAIN_SUFFIX}`)) return null
  return /^pr-(\d+)$/.exec(host.slice(0, -(PREVIEW_DOMAIN_SUFFIX.length + 1)))?.[1] ?? null
}

/**
 * A PR preview's Railway environment name.
 *
 * ⚠ **Railway prefixes it with the project: `SahajCloud-pr-<n>`.** Matching bare `pr-<n>`
 * alone switched the gate, the sign-in bypass and the fixed address off on every preview
 * while the specs, all written against `pr-<n>`, stayed green — so both forms match.
 */
const PREVIEW_ENVIRONMENT_NAME = /^(?:SahajCloud-)?pr-(\d+)$/

/**
 * True for the Railway environment name of a PR preview, and nothing else.
 *
 * ⚠ **Every preview decision keys on this, and on nothing a caller can write.** The gate,
 * the sign-in bypass and the login page's account list all turn on it, so they cover one
 * set and cannot drift apart. An earlier shape read the request's own `Host`, which fails
 * **open** on every host it does not recognise — an absent header, a `:port` suffix.
 *
 * ⚠ **An allowlist, not "any name but production".** `staging`, a renamed production or a
 * one-off `hotfix` is reached on a host no Worker answers for and no Access app covers, so
 * `true` there would publish every manager's record, with admin sign-in, on a public URL.
 */
export const isPreviewEnvironmentName = (name: string | undefined | null): boolean =>
  previewNumberFromEnvironmentName(name) !== null

/**
 * The pull-request number a preview environment's name names, or `null` — the
 * test above, with its answer. The gate reads this one.
 */
export const previewNumberFromEnvironmentName = (name: string | undefined | null): null | string =>
  (name && PREVIEW_ENVIRONMENT_NAME.exec(name.trim())?.[1]) || null

/**
 * The Cloudflare Access service-token headers, or none when either half is
 * missing.
 *
 * ⚠ **Both or neither.** Access reads a blank client id as a failed
 * service-token attempt and logs one, so a half-set pair is worse than an
 * unauthenticated request. The seed CLI and `playwright.config.ts` both attach
 * these and read their own environment — only the vendor's header names, which
 * nothing validates, are shared.
 */
export const accessTokenHeaders = (
  clientId: string | undefined,
  clientSecret: string | undefined,
): Record<string, string> =>
  clientId && clientSecret
    ? { 'CF-Access-Client-Id': clientId, 'CF-Access-Client-Secret': clientSecret }
    : {}
