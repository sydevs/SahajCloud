/**
 * `testData.createLecture` writes a row whose hook calls Nirmala Vidya. A spec
 * that forgets to mock the client must fail by name, not reach the network.
 */
import type { Payload } from 'payload'

import { describe, expect, it } from 'vitest'

import { testData } from '../utils/testData'

describe('testData.createLecture', () => {
  it('refuses when the Nirmala Vidya client is not mocked', async () => {
    await expect(testData.createLecture({} as Payload)).rejects.toThrow(
      /vi\.mock\('@\/lib\/lectures\/nirmalaVidyaApi'/,
    )
  })
})
