/**
 * The sycenters.org API, as the sync reads it.
 *
 * ⚠ **The live API is ahead of its published OpenAPI document.** `/cache` carries
 * `updated_at`, `name_regional`, `sync_platform` and `sync_id`, and a centre carries
 * `translation`, none of which the document names. The schemas below are what the
 * API answered on 2026-12-21, and every key beyond `id` is optional so a field
 * they drop skips a centre rather than failing the run.
 */

import pRetry from 'p-retry'
import { z } from 'zod'

import { serverEnv } from '@/lib/env/server'

const API_URL = 'https://sycenters.org/api'

/**
 * ⚠ **60 requests a minute, and a 429 comes back as an HTML page**, so the
 * status is all there is to read. One call at a time, a little over a second
 * apart, keeps a run under the limit with room for a retry.
 */
const MIN_INTERVAL_MS = 1_100
const ATTEMPT_TIMEOUT_MS = 30_000
const RETRIES = 4

const nullableText = z.string().nullish()

const cacheCentre = z.object({
  id: z.number().int(),
  name: nullableText,
  country: nullableText,
  state: nullableText,
  district: nullableText,
  time_day: nullableText,
  time_hour: z.number().int().nullish(),
  lat: z.number().nullish(),
  lng: z.number().nullish(),
  updated_at: nullableText,
  sync_platform: nullableText,
})

const translation = z.object({
  locale: z.string(),
  fields: z.object({ name: nullableText, description: nullableText }).nullish(),
})

const centre = cacheCentre.extend({
  city: nullableText,
  address: nullableText,
  description: nullableText,
  website: nullableText,
  registration_url: nullableText,
  contact_1_name: nullableText,
  contact_1_phone: nullableText,
  contact_1_email: nullableText,
  translation: translation.nullish(),
})

/** One centre as `/cache` lists it: enough to choose, never enough to list. */
export type CacheCentre = z.infer<typeof cacheCentre>
/** One centre as `/centers/{id}` answers it. */
export type Centre = z.infer<typeof centre>

/**
 * One `/cache` entry. ⚠ One that fails to parse still lists its centre, so its id
 * stays: dropping it would read as the centre leaving SYCenters, and trash its class.
 */
export function cacheEntry(entry: unknown): CacheCentre | null {
  const parsed = cacheCentre.safeParse(entry)
  if (parsed.success) return parsed.data
  const listed = z.object({ id: z.number().int() }).safeParse(entry)
  return listed.success ? { id: listed.data.id } : null
}

/** The fetches a sync makes, so a test can stand in for the network. */
export interface SyCentersApi {
  cache(): Promise<CacheCentre[]>
  /** The centre, or null when SYCenters no longer has it. */
  centre(id: number): Promise<Centre | null>
}

/** Thrown for credentials SYCenters refuses, which asking again cannot change. */
class Refused extends Error {}

/** The live API, or null when this deployment holds no credentials. */
export function syCentersApi(): SyCentersApi | null {
  const app = serverEnv.SYCENTERS_APP_ID
  const accessToken = serverEnv.SYCENTERS_ACCESS_TOKEN
  if (!app || !accessToken) return null
  const headers = { app, accessToken, Accept: 'application/json' }
  let nextAt = 0

  async function get(path: string): Promise<unknown | null> {
    return pRetry(
      async () => {
        const wait = nextAt - Date.now()
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
        nextAt = Date.now() + MIN_INTERVAL_MS
        const res = await fetch(`${API_URL}${path}`, {
          headers,
          signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
        })
        if (res.status === 404) return null
        if (res.status === 401 || res.status === 403) {
          throw new Refused(`SYCenters refused our credentials (HTTP ${res.status})`)
        }
        if (!res.ok) throw new Error(`SYCenters answered HTTP ${res.status} for ${path}`)
        return res.json()
      },
      {
        retries: RETRIES,
        // A 429 clears within the minute, so the waits climb to most of one.
        minTimeout: 5_000,
        factor: 2,
        shouldRetry: ({ error }) => !(error instanceof Refused),
      },
    )
  }

  return {
    async cache() {
      const body = z.object({ centers: z.array(z.unknown()) }).safeParse(await get('/cache'))
      if (!body.success) throw new Error('SYCenters /cache answered without a `centers` list')
      return body.data.centers.flatMap((entry) => cacheEntry(entry) ?? [])
    },
    async centre(id) {
      const body = await get(`/centers/${id}`)
      if (body === null) return null
      const parsed = z.object({ success: z.boolean(), center: centre }).safeParse(body)
      if (!parsed.success) throw new Error(`SYCenters /centers/${id} answered an unknown shape`)
      return parsed.data.success ? parsed.data.center : null
    },
  }
}
