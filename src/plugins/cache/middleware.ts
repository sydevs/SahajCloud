/**
 * Edge-cache middleware for the **built-in** Payload REST collection reads.
 *
 * The generated `REST_GET` route (`src/app/(payload)/api/[...slug]/route.ts`) must stay thin
 * and emits no cache headers, so a Next.js middleware is the one choke point that makes
 * `GET /api/<collection>` reads edge-cacheable without touching it. The custom endpoints
 * stamp their own headers in-handler ({@link publicReadCacheHeaders}) and
 * {@link matchCacheableRead} excludes them, so nothing is stamped twice.
 *
 * Edge-safe by construction: imports only `next/server` and the pure `./policy`. Importing
 * the barrel or a server-only sibling here pulls `serverEnv` / Payload into the Edge bundle.
 */
import type { NextRequest } from 'next/server'

import { NextResponse } from 'next/server'

import { buildCacheHeaders, isDraftRead, matchCacheableRead, PREVIEW_SECRET_HEADER } from './policy'

/**
 * Decides and applies edge-cache headers for a built-in REST read, and returns an unchanged
 * pass-through `NextResponse.next()` for anything that is not a cacheable client read.
 *
 * A preview read carries the preview-secret header and a draft read a truthy `?draft=`;
 * either answers `private, no-store`. The two are independent — a caller may legitimately
 * be authorised for drafts without holding the preview secret — and the response still must
 * not be stored where `Vary: Authorization` would replay it to every request sharing that
 * API key.
 */
export function handleCacheMiddleware(request: NextRequest): NextResponse {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return NextResponse.next()
  }

  const policy = matchCacheableRead(request.nextUrl.pathname)
  if (!policy) return NextResponse.next()

  const preview = request.headers.has(PREVIEW_SECRET_HEADER)
  const draft = isDraftRead(request.nextUrl.searchParams)
  // Only client (API-key) reads carry `Authorization`; without it the request is
  // a manager cookie read or anonymous — leave it DYNAMIC.
  const authed = request.headers.has('authorization')
  if (!preview && !authed) return NextResponse.next()

  const response = NextResponse.next()
  for (const [key, value] of Object.entries(buildCacheHeaders({ ...policy, preview, draft }))) {
    response.headers.set(key, value)
  }
  return response
}
