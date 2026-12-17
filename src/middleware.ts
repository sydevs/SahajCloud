/**
 * Next.js middleware: the Cloudflare Access gate for Railway previews, and the
 * single edge-cache choke point for built-in Payload REST collection reads.
 *
 * The gate comes first: a preview reached on its raw Railway host has skipped
 * Access entirely. What it passes goes on to `@/plugins/cache/middleware`.
 *
 * Deep-imports that plugin's Edge-safe `./middleware`, never the
 * `@/plugins/cache` barrel, which pulls `serverEnv`/Payload into an Edge bundle.
 * `next@16` deprecated `middleware` in favour of `proxy`, which defaults to
 * Node; the old name is kept deliberately, under its own ticket.
 */
import type { NextRequest } from 'next/server'

import { NextResponse } from 'next/server'

import { railwayEnvironmentName } from '@/lib/env/deploymentEnvironment'
import {
  PREVIEW_HEALTH_PATH,
  PREVIEW_PROXY_SECRET_HEADER,
  previewNumberFromEnvironmentName,
  previewOrigin,
} from '@/lib/preview/proxy'
import { handleCacheMiddleware } from '@/plugins/cache/middleware'

const refuse = (body: string): NextResponse =>
  new NextResponse(`${body}\n`, {
    status: 403,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })

/**
 * Refuse, or redirect, a request that reached a preview without passing through
 * the Worker. Returns `null` for anything that should be served.
 *
 * ⚠ **A preview is identified by Railway's own environment name, never by the
 * request.** A `Host` test fails **open** on every shape it does not recognise.
 */
function previewGate(request: NextRequest): NextResponse | null {
  // ⚠ **Through `railwayEnvironmentName`, never `process.env` here.** It takes
  // the legacy `RAILWAY_ENVIRONMENT` as well, and reading only
  // `RAILWAY_ENVIRONMENT_NAME` fails **open** where Railway set just the old one.
  // Zod-free, and literal member expressions, so it survives an Edge bundle.
  const pr = previewNumberFromEnvironmentName(railwayEnvironmentName())
  // ⚠ **Production and local dev are untouched**: neither is a PR's Railway
  // environment, and nothing here runs a second string test to establish that.
  if (!pr) return null

  const { method, nextUrl } = request
  const reading = method === 'GET' || method === 'HEAD'
  if (reading && nextUrl.pathname === PREVIEW_HEALTH_PATH) return null

  // ⚠ **The header's VALUE is compared.** Its name sits in a public repository,
  // and a preview's Railway host in an anonymously readable commit status, so a
  // presence-only test would be opened by anyone who read either. The Worker
  // `set`s the header before its subrequest, so the value never comes from outside.
  const expected = process.env.PREVIEW_PROXY_SECRET
  if (expected && request.headers.get(PREVIEW_PROXY_SECRET_HEADER) === expected) return null

  const fixed = previewOrigin(pr)
  // ⚠ **Fail closed on a missing secret.** With `PREVIEW_PROXY_SECRET` unset a
  // preview refuses everything but its health route — loud, and reported by the
  // smoke lane — rather than serving the whole admin panel to anyone.
  if (!expected) {
    return refuse(
      `This preview is misconfigured: it holds no proxy secret, so it cannot tell the ` +
        `gate in front of ${fixed} from anyone else, and refuses both.`,
    )
  }

  if (reading) {
    // Path and query are kept, so the Access login returns the visitor where they
    // meant to go. ⚠ **The `302` is explicit**: `NextResponse.redirect` defaults
    // to 307, and #1081 reads 302 throughout. Nothing here needs 307's method
    // guarantee — the branch serves GET and HEAD only.
    return NextResponse.redirect(`${fixed}${nextUrl.pathname}${nextUrl.search}`, 302)
  }

  return refuse(`This preview is served at ${fixed}.`)
}

export function middleware(request: NextRequest) {
  return previewGate(request) ?? handleCacheMiddleware(request)
}

export const config = {
  // Every path, because `/admin` on the raw Railway host would otherwise stay
  // open. The three exclusions are static assets the gate has no interest in and
  // the cache never stamped. ⚠ Matcher values must be build-time constants, so
  // every test the gate makes lives in the function body above.

  // ⚠ Next buffers a copy of every MATCHED request body, capped by
  // `experimental.proxyClientMaxBodySize` in `next.config.ts`, so this breadth
  // is pre-auth memory. Keep that cap strictly above `upload.requestSizeLimit`
  // (#938, #939).
  matcher: '/((?!_next/static|_next/image|favicon.ico).*)',
}
