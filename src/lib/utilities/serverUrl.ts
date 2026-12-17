import { serverEnv } from '@/lib/env'
import { railwayEnvironmentName, railwayPublicDomain } from '@/lib/env/deploymentEnvironment'
import { previewNumberFromEnvironmentName, previewOrigin } from '@/lib/preview/proxy'

/**
 * This deployment's own public URL: its fixed preview address on a Railway PR
 * preview, the configured server URL in production, and `localhost:PORT` with
 * neither.
 *
 * ⚠ **A Railway PR preview inherits `SAHAJCLOUD_URL` from production**, so
 * before the preview branch existed every link a preview composed — a sign-in
 * link, an unsubscribe, a feedback form — addressed the live site, and following
 * one left the preview. The preview's own fixed address is the honest answer,
 * and it is also the only one Cloudflare Access serves.
 */
export function getServerUrl(): string {
  const preview = previewServerUrl()
  if (preview) return preview

  // Prefer explicit environment variable
  if (serverEnv.SAHAJCLOUD_URL) {
    return serverEnv.SAHAJCLOUD_URL
  }

  // Use PORT environment variable (validated with default of 3000)
  const port = serverEnv.PORT
  return `http://localhost:${port}`
}

/**
 * The fixed `pr-<n>` address, on a Railway preview only. The **name** decides,
 * not `RAILWAY_PUBLIC_DOMAIN` — the same answer the gate and the sign-in bypass
 * read, so a deployment cannot compose links for an address nothing serves it at.
 */
function previewServerUrl(): string | undefined {
  // `railwayEnvironmentName()` is the one reader of the two variables Railway
  // sets for this: no schema describes either, and reading only the newer one
  // answers `undefined` on an environment carrying only the legacy one.
  const pr = previewNumberFromEnvironmentName(railwayEnvironmentName())
  return pr ? previewOrigin(pr) : undefined
}

/**
 * The origins a cookie-authenticated request may come from: this deployment's
 * own public URL, and the Railway domain it is actually served on.
 *
 * ⚠ **Both entries are load-bearing on a preview.** Through the Worker a
 * reviewer's browser sends `Origin:` the fixed address, so without it here
 * Payload's `csrf` list does not hold the origin — the session cookie is
 * ignored, and each write (an upload, a save) answers 403 as an anonymous caller
 * while page loads, which send no `Origin`, keep working. CI's own fill is
 * unaffected: a bearer request carries no cookie and no `Origin`.
 */
export function ownOrigins(): string[] {
  const domain = railwayPublicDomain()
  return [...new Set([getServerUrl(), ...(domain ? [`https://${domain}`] : [])])]
}
