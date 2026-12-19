import type { Payload } from 'payload'

import { describe, it, beforeAll, afterAll, expect } from 'vitest'

import type { Client } from '@/payload-types'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

describe('Client Hooks', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let adminUserId: number

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup
    adminUserId = testEnv.adminUser.id
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('usage stats', () => {
    it('initializes usage stats on create', async () => {
      const client = await testData.createClient(payload, adminUserId)

      expect(client.usage).toBeDefined()
      expect(client.usage?.dailyRequests).toBe(0)
      expect(client.usage?.peakDailyRequests).toBe(0)
      expect(client.usage?.lastRequestAt).toBeNull()
    })

    it('preserves existing usage stats on update', async () => {
      const client = await testData.createClient(payload, adminUserId, {
        label: 'Usage Stats Client',
        usage: {
          dailyRequests: 50,
          peakDailyRequests: 75,
          lastRequestAt: new Date().toISOString(),
        },
      })

      // Update the client name
      const updated = (await payload.update({
        collection: 'clients',
        id: client.id,
        data: {
          label: 'Updated Client Name',
        },
      })) as Client

      // usage should be preserved
      expect(updated.usage?.dailyRequests).toBe(50)
      expect(updated.usage?.peakDailyRequests).toBe(75)
    })
  })

  describe('ensureClientId', () => {
    it('auto-populates a UUID clientId on create when absent', async () => {
      const client = await testData.createClient(payload, adminUserId, {
        label: 'Client Without clientId',
      })

      expect(client.clientId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      )
    })

    it('preserves an explicitly-provided clientId on create (e.g. Atlas key)', async () => {
      const client = await testData.createClient(payload, adminUserId, {
        label: 'Client With Atlas clientId',
        clientId: 'atlas-supplied-key',
      })

      expect(client.clientId).toBe('atlas-supplied-key')
    })

    it('never overwrites clientId on update', async () => {
      const client = await testData.createClient(payload, adminUserId, {
        label: 'Client clientId Stability',
      })
      const original = client.clientId
      expect(original).toBeTruthy()

      const updated = (await payload.update({
        collection: 'clients',
        id: client.id,
        data: { label: 'Renamed Client' },
      })) as Client

      expect(updated.clientId).toBe(original)
    })
  })

  describe('domain list column', () => {
    it('reads site.domain on a list read, including one selecting only the column', async () => {
      const client = await testData.createClient(payload, adminUserId, {
        label: 'Domain Column Client',
        site: { domain: 'domain-column.example' },
      })

      const listed = await payload.find({
        collection: 'clients',
        where: { id: { equals: client.id } },
        overrideAccess: true,
      })
      expect(listed.docs[0]?.domain).toBe('domain-column.example')

      const narrow = await payload.find({
        collection: 'clients',
        where: { id: { equals: client.id } },
        select: { domain: true },
        overrideAccess: true,
      })
      expect(narrow.docs[0]?.domain).toBe('domain-column.example')
    })
  })

  // Note: checkHighUsageAlert hook was removed and moved to usagePlugin.
  // High usage alerts are now handled by the trackUsage task handler.
})
