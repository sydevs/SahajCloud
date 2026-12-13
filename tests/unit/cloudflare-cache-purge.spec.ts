import type { Config, Payload } from 'payload'

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/env', () => ({
  serverEnv: {
    CLOUDFLARE_ZONE_ID: undefined,
    CLOUDFLARE_API_KEY: undefined,
  },
}))

import { CheckCachePurge } from '@/jobs/CheckCachePurge/CheckCachePurge'
import { serverEnv } from '@/lib/env'
import { ExpectedJobFailure } from '@/lib/jobs/expectedFailure'
import { cachePlugin } from '@/plugins/cache'
import { CACHEABLE_GLOBALS } from '@/plugins/cache/policy'
import { checkCloudflarePurge, PURGE_CHECK_TAG, purgeCloudflareCache } from '@/plugins/cache/purge'

import { runTaskHandler } from '../utils/taskRunner'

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

const response = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), { status })

beforeEach(() => {
  vi.clearAllMocks()
  env.CLOUDFLARE_ZONE_ID = undefined
  env.CLOUDFLARE_API_KEY = undefined
  vi.unstubAllEnvs()
})

describe('purgeCloudflareCache', () => {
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
    const fetchFn = vi.fn().mockResolvedValue(response(200, { success: true }))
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
    const fetchFn = vi.fn().mockResolvedValue(response(200, { success: true }))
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
    const fetchFn = vi.fn().mockResolvedValue(response(403, { success: false }))
    expect(await purgeCloudflareCache({ tags: ['meditations'] }, { fetchFn, logger })).toBe(false)
    expect(logger.warn).toHaveBeenCalled()
  })

  // The silence this plugin's check exists to break: a refusal Cloudflare
  // answers 200 is still a refusal, and every caller discards the boolean.
  it('returns false on a 200 that says success: false, warning with the codes', async () => {
    configure()
    const fetchFn = vi
      .fn()
      .mockResolvedValue(response(200, { success: false, errors: [{ code: 10000, message: 'x' }] }))
    expect(await purgeCloudflareCache({ tags: ['meditations'] }, { fetchFn, logger })).toBe(false)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'HTTP 200 (10000 x)' }),
    )
  })

  it('treats an OK response with an unreadable body as accepted', async () => {
    configure()
    const fetchFn = vi.fn().mockResolvedValue(new Response('not json', { status: 200 }))
    expect(await purgeCloudflareCache({ tags: ['meditations'] }, { fetchFn, logger })).toBe(true)
    expect(logger.warn).not.toHaveBeenCalled()
  })
})

describe('checkCloudflarePurge', () => {
  it('does nothing outside production, even with a key', async () => {
    configure()
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'pr-1234')
    const fetchFn = vi.fn()
    await expect(checkCloudflarePurge({ fetchFn })).resolves.toBeUndefined()
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it.each([
    ['zone', { CLOUDFLARE_API_KEY: 'k' }, 'CLOUDFLARE_ZONE_ID'],
    ['key', { CLOUDFLARE_ZONE_ID: 'z' }, 'CLOUDFLARE_API_KEY'],
  ])('throws in production with an unset %s, naming it', async (_, vars, name) => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
    Object.assign(env, vars)
    const fetchFn = vi.fn()
    await expect(checkCloudflarePurge({ fetchFn })).rejects.toThrow(name)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('passes on a 2xx, sending the no-op tag purge', async () => {
    configure()
    const fetchFn = vi.fn().mockResolvedValue(response(200, { success: true }))
    await expect(checkCloudflarePurge({ fetchFn })).resolves.toBeUndefined()
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.cloudflare.com/client/v4/zones/zone123/purge_cache')
    expect(JSON.parse(init.body as string)).toEqual({ tags: [PURGE_CHECK_TAG] })
  })

  it('throws on a 200 that says success: false', async () => {
    configure()
    const fetchFn = vi
      .fn()
      .mockResolvedValue(response(200, { success: false, errors: [{ code: 1001, message: 'x' }] }))
    await expect(checkCloudflarePurge({ fetchFn })).rejects.toThrow(/HTTP 200 \(1001 x\)/)
  })

  it('throws on a 403, naming the status and code but never the key', async () => {
    configure()
    const fetchFn = vi.fn().mockResolvedValue(
      response(403, {
        success: false,
        errors: [{ code: 10000, message: 'Authentication error' }],
      }),
    )
    const error = await checkCloudflarePurge({ fetchFn }).catch((e: unknown) => e as Error)
    expect(error?.message).toMatch(/403.*10000/)
    expect(error?.message).not.toContain('token-abc')
  })

  it('throws on a non-2xx with no readable body', async () => {
    configure()
    const fetchFn = vi.fn().mockResolvedValue(response(502))
    await expect(checkCloudflarePurge({ fetchFn })).rejects.toThrow('HTTP 502')
  })

  it('lets a network error or timeout through', async () => {
    configure()
    const fetchFn = vi.fn().mockRejectedValue(new Error('The operation timed out'))
    await expect(checkCloudflarePurge({ fetchFn })).rejects.toThrow('timed out')
  })
})

describe('CheckCachePurge task', () => {
  const run = () => runTaskHandler(CheckCachePurge, { payload: {} as Payload })

  // An ExpectedJobFailure would reach Sentry at `warning`, which the weekly audit does not file.
  it('fails with a plain Error in production when the key is unset', async () => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
    const error = await run().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(ExpectedJobFailure)
  })

  it('succeeds outside production', async () => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'staging')
    await expect(run()).resolves.toBeNull()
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
