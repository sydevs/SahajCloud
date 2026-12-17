/**
 * The Cloudflare Worker in front of every Railway preview of this app. It answers
 * `pr-<n>.cloud-preview.sydevelopers.com`, a Workers Custom Domain created on the
 * PR's first push, looks that PR's Railway host up in KV, and passes the request
 * on with the shared-secret header the app's gate requires. Cloudflare Access runs
 * **ahead** of it on a Custom Domain, so nothing here authenticates anyone — one
 * worker-level Access app covers every address, not one per PR.
 *
 * ⚠ **Deployed by hand, not from CI.** The pull request that ships this gate
 * gates its own preview, so a broken Worker could not be fixed from inside it.
 */
import {
  PREVIEW_PROXY_SECRET_HEADER,
  previewHostKey,
  previewNumberFromProxyHost,
} from '../src/lib/preview/proxy'

/**
 * The KV namespace binding, narrowed to the one read this Worker makes. `wrangler
 * deploy` bundles this file with no dependency, so every Workers type here is cut
 * to what it uses.
 */
export interface PreviewHostStore {
  get(key: string): Promise<null | string>
}

export interface Env {
  /** `pr-<n>` → the Railway host `scripts/get-railway-preview-url.ts` discovered. */
  PREVIEW_HOSTS: PreviewHostStore
  /** The value the app's gate requires, shared with Railway's preview variables. */
  PREVIEW_PROXY_SECRET: string
}

/**
 * Cloudflare's `cf` option, absent from `lib.dom`. `cacheTtl: -1` is half of
 * never-cache — a Worker runs ahead of the cache, so the zone's rule is evaluated
 * on this subrequest, not the inbound one; the response header is the other half.
 * ⚠ It needs the `request_cf_overrides_cache_rules` flag, or it is ignored silently.
 */
type ProxyInit = RequestInit & { cf?: { cacheTtl?: number } }

/** Never-cache, stamped on everything this Worker returns. */
const NO_STORE = 'private, no-store'

const plain = (status: number, body: string): Response =>
  new Response(`${body}\n`, {
    status,
    headers: { 'Cache-Control': NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' },
  })

/**
 * Proxy one request to its PR's Railway host.
 *
 * `fetcher` is injected so `tests/unit/preview-proxy.spec.ts` can assert the
 * subrequest without a network; the Worker itself passes the global `fetch`.
 */
export async function handle(
  request: Request,
  env: Env,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url)
  const pr = previewNumberFromProxyHost(url.hostname)
  if (!pr) return plain(404, `No preview is served at ${url.hostname}.`)

  const upstreamHost = await env.PREVIEW_HOSTS.get(previewHostKey(pr))
  if (!upstreamHost) {
    return plain(
      503,
      `Pull request #${pr} has no Railway preview yet. Its address is registered once CI ` +
        `discovers the deploy.`,
    )
  }

  // ⚠ **Never `new URL(path, base)`.** A relative reference beginning `//` is
  // scheme-relative, so it REPLACES the base's authority: `//evil.example/x` would
  // proxy to `https://evil.example/x` with the shared secret, the caller's cookies
  // and their Access assertion, under this preview's origin. Assigning parts keeps it.
  const target = new URL(`https://${upstreamHost}`)
  target.pathname = url.pathname
  target.search = url.search
  const headers = new Headers(request.headers)
  headers.set(PREVIEW_PROXY_SECRET_HEADER, env.PREVIEW_PROXY_SECRET)

  const init: ProxyInit = {
    method: request.method,
    headers,
    body: request.body,
    // The app's own 302s — a sign-in redeem, Payload's admin redirects — are
    // the visitor's to follow at the fixed address. Following them here would
    // resolve them against the Railway host.
    redirect: 'manual',
    cf: { cacheTtl: -1 },
  }

  const upstream = await fetcher(target, init)

  // ⚠ **Hand the body straight back.** `POST /api/seed/<script>` streams its
  // progress as SSE with a heartbeat every 5 s, so reading the body to
  // completion before responding would hold the whole fill and report nothing
  // until it ended.
  const response = new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: upstream.headers,
  })
  response.headers.set('Cache-Control', NO_STORE)
  return response
}

const worker = {
  fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
}

export default worker
