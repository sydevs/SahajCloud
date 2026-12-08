import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/env', () => ({
  serverEnv: { CLOUDFLARE_ZONE_ID: undefined, CLOUDFLARE_API_KEY: undefined },
}))

import { CheckCachePurge } from '@/jobs/CheckCachePurge/CheckCachePurge'
import { serverEnv } from '@/lib/env'
import { checkCloudflarePurge, PURGE_CHECK_TAG } from '@/plugins/cache/purge'

const env = serverEnv as { CLOUDFLARE_ZONE_ID?: string; CLOUDFLARE_API_KEY?: string }

const response = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), { status })

function configure() {
  env.CLOUDFLARE_ZONE_ID = 'zone123'
  env.CLOUDFLARE_API_KEY = 'token-abc'
  vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
}

describe('checkCloudflarePurge', () => {
  beforeEach(() => {
    env.CLOUDFLARE_ZONE_ID = undefined
    env.CLOUDFLARE_API_KEY = undefined
    vi.unstubAllEnvs()
  })

  it('does nothing outside production, even with a key', async () => {
    configure()
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'pr-1234')
    const fetchFn = vi.fn()
    expect(await checkCloudflarePurge({ fetchFn })).toEqual({ ok: true, skipped: true })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it.each([
    ['zone', { CLOUDFLARE_ZONE_ID: undefined, CLOUDFLARE_API_KEY: 'k' }, 'CLOUDFLARE_ZONE_ID'],
    ['key', { CLOUDFLARE_ZONE_ID: 'z', CLOUDFLARE_API_KEY: undefined }, 'CLOUDFLARE_API_KEY'],
  ])('fails in production with an unset %s', async (_, vars, name) => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
    Object.assign(env, vars)
    const fetchFn = vi.fn()
    const result = await checkCloudflarePurge({ fetchFn })
    expect(result).toMatchObject({ ok: false })
    expect(JSON.stringify(result)).toContain(name)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('succeeds on 2xx, sending the no-op tag purge', async () => {
    configure()
    const fetchFn = vi.fn().mockResolvedValue(response(200, { success: true }))
    expect(await checkCloudflarePurge({ fetchFn })).toEqual({ ok: true, skipped: false })
    const [url, init] = fetchFn.mock.calls[0]!
    expect(url).toBe('https://api.cloudflare.com/client/v4/zones/zone123/purge_cache')
    expect(JSON.parse(init.body)).toEqual({ tags: [PURGE_CHECK_TAG] })
  })

  it('fails on a 403, naming the status and code but never the key', async () => {
    configure()
    const fetchFn = vi
      .fn()
      .mockResolvedValue(
        response(403, { errors: [{ code: 10000, message: 'Authentication error' }] }),
      )
    const result = await checkCloudflarePurge({ fetchFn })
    expect(result.ok).toBe(false)
    const reason = (result as { reason: string }).reason
    expect(reason).toContain('403')
    expect(reason).toContain('10000')
    expect(reason).not.toContain('token-abc')
  })

  it('fails on a non-2xx with no readable body', async () => {
    configure()
    const result = await checkCloudflarePurge({ fetchFn: vi.fn().mockResolvedValue(response(502)) })
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('502') })
  })

  it('fails on a network error or timeout', async () => {
    configure()
    const fetchFn = vi.fn().mockRejectedValue(new Error('The operation timed out'))
    const result = await checkCloudflarePurge({ fetchFn })
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('timed out') })
  })
})

describe('CheckCachePurge task', () => {
  beforeEach(() => {
    env.CLOUDFLARE_ZONE_ID = undefined
    env.CLOUDFLARE_API_KEY = undefined
    vi.unstubAllEnvs()
  })

  const run = () =>
    (CheckCachePurge.handler as (args: unknown) => Promise<unknown>)({
      req: { payload: { logger: { info: vi.fn() } } },
    })

  it('throws a plain Error in production when the key is unset, so Sentry gets an error', async () => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
    const error = await run().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).name).toBe('Error')
  })

  it('succeeds outside production', async () => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'staging')
    await expect(run()).resolves.toEqual({ output: { skipped: true } })
  })
})
