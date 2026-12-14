import type { Config, Payload } from 'payload'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
import {
  checkCloudflarePurge,
  flushCachePurges,
  PURGE_CHECK_TAG,
  purgeCloudflareCache,
  queueCachePurge,
} from '@/plugins/cache/purge'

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

/** One answer, built per attempt: a `Response` body reads only once. */
type Answer = () => Response

const accepted: Answer = () => response(200, { success: true })
/** Cloudflare's purge rate limit, which it answers both above and below a 429. */
const rateLimited =
  (status = 429): Answer =>
  () =>
    response(status, { success: false, errors: [{ code: 1134, message: 'rate limit reached' }] })

/** Answers each attempt in turn, repeating the last once the list runs out. */
function answering(...answers: Answer[]) {
  let attempt = 0
  return vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
    Promise.resolve(answers[Math.min(attempt++, answers.length - 1)]!()),
  )
}

/** Each purge body sent, in order. */
const sent = (fetchFn: ReturnType<typeof answering>): unknown[] =>
  fetchFn.mock.calls.map(([, init]) => JSON.parse(init!.body as string))

/** Run the queue to its end: the coalescing window, then the request and its backoff. */
async function settle(): Promise<void> {
  await vi.runAllTimersAsync()
  await flushCachePurges()
}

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

  // The refusal a burst earns, and the one the TTL would otherwise have to
  // cover: asking again is what makes the purge after a burst land (#1394).
  describe('the rate limit', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    /** Run the call to its end with the backoff skipped. */
    const settled = async <T>(promise: Promise<T>): Promise<T> => {
      await vi.runAllTimersAsync()
      return promise
    }

    it.each([
      ['a 429', rateLimited()],
      ['a 200 carrying code 1134', rateLimited(200)],
    ])('retries %s and takes the answer after it, warning about neither', async (_, refused) => {
      configure()
      const fetchFn = answering(refused, accepted)
      expect(await settled(purgeCloudflareCache({ tags: ['events'] }, { fetchFn, logger }))).toBe(
        true,
      )
      expect(fetchFn).toHaveBeenCalledTimes(2)
      expect(logger.warn).not.toHaveBeenCalled()
    })

    it('warns once, naming the code, when the limit outlasts the attempts', async () => {
      configure()
      const fetchFn = answering(rateLimited())
      expect(await settled(purgeCloudflareCache({ tags: ['events'] }, { fetchFn, logger }))).toBe(
        false,
      )
      expect(fetchFn).toHaveBeenCalledTimes(3)
      expect(logger.warn).toHaveBeenCalledTimes(1)
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ reason: expect.stringContaining('1134') as string }),
      )
    })

    // A missing permission or a wrong zone answers the same however often it is asked.
    it('does not retry a refusal that is not the rate limit', async () => {
      configure()
      const fetchFn = answering(() => response(403, { success: false }))
      expect(await settled(purgeCloudflareCache({ tags: ['events'] }, { fetchFn, logger }))).toBe(
        false,
      )
      expect(fetchFn).toHaveBeenCalledTimes(1)
    })
  })
})

/**
 * The coalescing queue (#1394): one purge carries every tag dirtied around it,
 * so a bulk write cannot spend the zone's rate limit one row at a time.
 */
describe('queueCachePurge', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(async () => {
    await settle()
    vi.useRealTimers()
  })

  it('sends one purge for 50 writes inside the window, not 50', async () => {
    configure()
    const fetchFn = answering(accepted)
    for (let i = 0; i < 50; i++) queueCachePurge(['events'], { fetchFn, logger })
    await settle()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(sent(fetchFn)).toEqual([{ tags: ['events'] }])
  })

  it('carries every tag dirtied in the window in one request', async () => {
    configure()
    const fetchFn = answering(accepted)
    queueCachePurge(['events'], { fetchFn, logger })
    queueCachePurge(['wm-web-config', 'pages'], { fetchFn, logger })
    queueCachePurge(['events'], { fetchFn, logger })
    await settle()
    expect(sent(fetchFn)).toEqual([{ tags: ['events', 'wm-web-config', 'pages'] }])
  })

  // Otherwise a write landing mid-request would be answered by the batch that
  // was composed before it, and its own change would never be purged.
  it('opens a fresh window for a write that arrives while the request is in flight', async () => {
    configure()
    const fetchFn = vi.fn(async () => {
      if (fetchFn.mock.calls.length === 1) queueCachePurge(['pages'], { fetchFn, logger })
      return response(200, { success: true })
    })
    queueCachePurge(['events'], { fetchFn, logger })
    await settle()
    expect(sent(fetchFn)).toEqual([{ tags: ['events'] }, { tags: ['pages'] }])
  })

  it('queues nothing, and starts no timer, outside production', () => {
    configure()
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'pr-1234')
    const fetchFn = answering(accepted)
    queueCachePurge(['events'], { fetchFn, logger })
    expect(vi.getTimerCount()).toBe(0)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  // What `exitAfterFlush` buys an operator script: without it the process ends
  // on top of a purge it never sent.
  it('resolves the flush only once the pending request has answered', async () => {
    configure()
    let answer = () => {}
    const fetchFn = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          answer = () => resolve(response(200, { success: true }))
        }),
    )
    let flushed = false
    queueCachePurge(['events'], { fetchFn, logger })
    void flushCachePurges().then(() => (flushed = true))

    await vi.runAllTimersAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(flushed).toBe(false)

    answer()
    await vi.runAllTimersAsync()
    expect(flushed).toBe(true)
  })

  it('resolves at once when nothing is queued', async () => {
    await expect(flushCachePurges()).resolves.toBeUndefined()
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

  /** Fire the global's own purge hook, as a save of it does. */
  async function saveGlobal(context: Record<string, unknown>): Promise<void> {
    const [web] = cachePlugin({
      globals: [{ slug: 'wm-web-config', fields: [] }],
    } as unknown as Config).globals!
    const hook = web!.hooks!.afterChange!.at(-1)!
    await hook({ doc: {}, req: { context, payload: { logger } } } as never)
  }

  describe('what a save sends', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(async () => {
      await settle()
      vi.useRealTimers()
      vi.unstubAllGlobals()
    })

    // A page's place in a service is read off these two globals, so saving one
    // changes cached page reads with no page row written.
    it('purges the pages tag beside its own when a configuration global changes', async () => {
      configure()
      const fetchFn = answering(accepted)
      vi.stubGlobal('fetch', fetchFn)
      await saveGlobal({})
      await settle()
      expect(sent(fetchFn)).toEqual([{ tags: ['wm-web-config', 'pages'] }])
    })

    // The preview fixture seeds both configuration globals, and the zone it
    // would purge is production's.
    it('purges nothing for a preview fixture write', async () => {
      configure()
      const fetchFn = answering(accepted)
      vi.stubGlobal('fetch', fetchFn)
      await saveGlobal({ fixture: true })
      await settle()
      expect(fetchFn).not.toHaveBeenCalled()
    })
  })

  it('leaves a non-cacheable global untouched', () => {
    // `wm-app-status` is the real one: an operator readiness report, read in
    // the admin over cookie auth, deliberately DYNAMIC.
    expect(hookedSlugs()).not.toContain('wm-app-status')
  })
})
