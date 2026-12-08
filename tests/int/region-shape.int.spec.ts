import type { Payload } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Region } from '@/payload-types'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

/**
 * `shape` is computed on read from the files in `src/collections/Regions/shapes/`, off the
 * region's level and code. The atlas selects it alone, so the inputs have to come back
 * into the select by themselves (`virtualFieldInputs`).
 */
describe('Regions shape', () => {
  let payload: Payload
  let cleanup: (() => Promise<void>) | undefined
  let state: Region

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    state = await testData.createRegion(payload, { level: 'region', isoCode: 'IN-MH' })
  })

  afterAll(async () => {
    await cleanup?.()
  })

  it("reads a state's outline when the read selects nothing else", async () => {
    const read = await payload.findByID({
      collection: 'regions',
      id: state.id,
      select: { shape: true },
    })
    expect(read.shape?.type).toMatch(/Polygon$/)
  })

  it("reads a country's by its code too", async () => {
    const country = await testData.createRegion(payload, { level: 'country', isoCode: 'IS' })
    const read = await payload.findByID({
      collection: 'regions',
      id: country.id,
      select: { shape: true },
    })
    expect(read.shape?.type).toMatch(/Polygon$/)
  })

  it('leaves it out of a region populated through a relationship', async () => {
    const city = await testData.createRegion(payload, { level: 'city', parent: state.id })
    const read = await payload.findByID({ collection: 'regions', id: city.id, depth: 1 })
    const parent = read.parent as Region

    expect(parent.id).toBe(state.id)
    expect(parent).not.toHaveProperty('shape')
  })
})
