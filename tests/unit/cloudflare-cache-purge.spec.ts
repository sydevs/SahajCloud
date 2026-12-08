import type { Config } from 'payload'

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/env', () => ({
  serverEnv: {
    CLOUDFLARE_ZONE_ID: undefined,
    CLOUDFLARE_API_KEY: undefined,
  },
}))

import { serverEnv } from '@/lib/env'
import { cachePlugin } from '@/plugins/cache'
import { CACHEABLE_GLOBALS } from '@/plugins/cache/policy'
import { purgeCloudflareCache } from '@/plugins/cache/purge'

const env = serverEnv as {
  CLOUDFLARE_ZONE_ID?: string
  CLOUDFLARE_API_KEY?: string
}
const logger = { warn: vi.fn(), debug: vi.fn() }

function configure() {
  env.CLOUDFLARE_ZONE_ID = 'zone123'
  env.CLOUDFLARE_API_KEY = 'token-abc'
  vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
}

describe('purgeCloudflareCache', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    env.CLOUDFLARE_ZONE_ID = undefined
    env.CLOUDFLARE_API_KEY = undefined
    vi.unstubAllEnvs()
  })

  it('is a no-op (returns false, no request) when zone/token are unset', async () => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
    const fetchFn = vi.fn()
    expect(await purgeCloudflareCache({ tags: ['meditations'] }, { fetchFn, logger })).toBe(false)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it("is a no-op on a PR preview, which carries production's key and zone", async () => {
    configure()
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'pr-1234')
    const fetchFn = vi.fn()
    expect(await purgeCloudflareCache({ tags: ['meditations'] }, { fetchFn, logger })).toBe(false)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('POSTs a tag purge to the configured zone', async () => {
    configure()
    const fetchFn = vi.fn().mockResolvedValue({ ok: true } as Response)
    const ok = await purgeCloudflareCache(
      { tags: ['meditations', 'lectures'] },
      { fetchFn, logger },
    )
    expect(ok).toBe(true)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0] as [
      string,
      RequestInit & { headers: Record<string, string> },
    ]
    expect(url).toBe('https://api.cloudflare.com/client/v4/zones/zone123/purge_cache')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe('Bearer token-abc')
    expect(JSON.parse(init.body as string)).toEqual({ tags: ['meditations', 'lectures'] })
  })

  it('falls back to files when no tags are given', async () => {
    configure()
    const fetchFn = vi.fn().mockResolvedValue({ ok: true } as Response)
    await purgeCloudflareCache({ files: ['https://cloud.example/x'] }, { fetchFn, logger })
    const init = fetchFn.mock.calls[0][1] as RequestInit
    expect(JSON.parse(init.body as string)).toEqual({ files: ['https://cloud.example/x'] })
  })

  it('returns false without a request when neither tags nor files are given', async () => {
    configure()
    const fetchFn = vi.fn()
    expect(await purgeCloudflareCache({}, { fetchFn, logger })).toBe(false)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('is best-effort: returns false (never throws) when the request rejects', async () => {
    configure()
    const fetchFn = vi.fn().mockRejectedValue(new Error('network'))
    expect(await purgeCloudflareCache({ tags: ['meditations'] }, { fetchFn, logger })).toBe(false)
    expect(logger.warn).toHaveBeenCalled()
  })

  it('returns false on a non-OK response', async () => {
    configure()
    const fetchFn = vi.fn().mockResolvedValue({ ok: false, status: 403 } as Response)
    expect(await purgeCloudflareCache({ tags: ['meditations'] }, { fetchFn, logger })).toBe(false)
    expect(logger.warn).toHaveBeenCalled()
  })
})

/**
 * Which globals `cachePlugin` attaches its write hook to (#710).
 *
 * One set, `CACHEABLE_GLOBALS`: the Cloudflare edge is the only cache this app
 * invalidates. The assertion is written against the set rather than a literal
 * list, so adding a cacheable global cannot leave it unpurged.
 */
describe('cachePlugin global hook attachment (#710)', () => {
  const globalSlugs = [...new Set([...CACHEABLE_GLOBALS, 'wm-app-status'])]

  function hookedSlugs(): string[] {
    const result = cachePlugin({
      globals: globalSlugs.map((slug) => ({ slug, fields: [] })),
    } as unknown as Config)
    return (result.globals ?? [])
      .filter((global) => (global.hooks?.afterChange?.length ?? 0) > 0)
      .map((global) => global.slug)
  }

  it('attaches to exactly the cacheable globals', () => {
    expect(hookedSlugs().sort()).toEqual([...CACHEABLE_GLOBALS].sort())
  })

  // A page's place in a service is read off these two globals, so saving one
  // changes cached page reads with no page row written.
  it('purges the pages tag beside its own when a configuration global changes', async () => {
    configure()
    const fetchFn = vi.fn(async () => new Response('{"success":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchFn)
    try {
      const [web] = cachePlugin({
        globals: [{ slug: 'wm-web-config', fields: [] }],
      } as unknown as Config).globals!
      const hook = web!.hooks!.afterChange!.at(-1)!
      await hook({ doc: {}, req: { context: {}, payload: { logger } } } as never)
      await vi.waitFor(() => expect(fetchFn).toHaveBeenCalled())

      const body = JSON.parse(
        (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
      )
      expect(body.tags).toEqual(['wm-web-config', 'pages'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // The preview fixture seeds both configuration globals, and the zone it would
  // purge is production's.
  it('purges nothing for a preview fixture write', async () => {
    configure()
    const fetchFn = vi.fn(async () => new Response('{"success":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchFn)
    try {
      const [web] = cachePlugin({
        globals: [{ slug: 'wm-web-config', fields: [] }],
      } as unknown as Config).globals!
      const hook = web!.hooks!.afterChange!.at(-1)!
      await hook({ doc: {}, req: { context: { fixture: true }, payload: { logger } } } as never)
      expect(fetchFn).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('leaves a non-cacheable global untouched', () => {
    // `wm-app-status` is the real one: an operator readiness report, read in
    // the admin over cookie auth, deliberately DYNAMIC.
    expect(hookedSlugs()).not.toContain('wm-app-status')
  })
})
