import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { flushCachePurges } = vi.hoisted(() => ({ flushCachePurges: vi.fn() }))
vi.mock('@/plugins/cache', () => ({ flushCachePurges }))

import { exitAfterFlush } from '../../scripts/lib/payloadBoot'

/**
 * The one thing standing between a bulk operator run and a stale edge cache
 * (#1394). A write queues its tags for a trailing purge, so a process that
 * exits before the queue drains sends nothing and the edge keeps answering
 * with pre-write data until the tag's TTL runs out.
 */
/** The flush and the exit it chains are microtasks, so a caller sees neither. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve))

describe('exitAfterFlush', () => {
  const order: string[] = []

  beforeEach(() => {
    order.length = 0
    flushCachePurges.mockImplementation(async () => void order.push('flush'))
    vi.spyOn(process.stdout, 'write').mockImplementation(((_: string, done: () => void) => {
      order.push('write')
      done()
      return true
    }) as never)
    vi.spyOn(process, 'exit').mockImplementation((() => void order.push('exit')) as never)
  })

  // Both spies are on the process, not a module, so a reporter writing to
  // stdout after a case would land in `order`.
  afterEach(() => vi.restoreAllMocks())

  it('sends every queued purge before stdout flushes and the process exits', async () => {
    exitAfterFlush(0)
    await settled()
    expect(order).toEqual(['flush', 'write', 'exit'])
  })

  it('exits with the code it was given', async () => {
    exitAfterFlush(1)
    await settled()
    expect(process.exit).toHaveBeenCalledWith(1)
  })
})
