import { serverEnv } from '@/lib/env/server'
import type { Client } from '@/payload-types'

/**
 * Where a client's map runs in a browser: on a website's own page, or on the atlas itself, which an
 * app opens in a WebView. Its key is accepted from this host alone, and its widget reports this page.
 *
 * ⚠ Never what we verify or publish links on. That is `client.site`, where an app names no page.
 */
export const mapSite = (client: Pick<Client, 'type' | 'site'>): NonNullable<Client['site']> =>
  client.type === 'app'
    ? { ...client.site, domain: serverEnv.SAHAJATLAS_URL, page: '/' }
    : (client.site ?? {})
