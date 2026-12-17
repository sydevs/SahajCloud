import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import configPromise from '@/payload.config'

import { clientEntries, SRC } from '../utils/importGraph'

const ICON = 'components/branding/Icon'

/**
 * #868 — `@payloadcms/next` pushes a `get /og` endpoint into `config.endpoints` on the first
 * REST request, rendering `admin.components.graphics.Icon` as a SERVER component
 * (`routes/rest/og/image.js`). Our Icon is a client component reading `useProject()`, so it threw
 * inside a streaming `ImageResponse` — a 502 at the edge. `'off'` returns 400 before rendering.
 */
describe('admin Open Graph images', () => {
  /**
   * The three assertions are one coupling, not three facts: the switch may be reverted only once
   * the slot renders on a server, and the admin chrome shares that slot, so it needs the client
   * component. `clientEntries()` owns what counts as a `'use client'` file, cross-checked against
   * a TypeScript parse in `client-bundle-safety.spec.ts` — a second definition here would drift.
   */
  it('are disabled, because the Icon slot cannot render on the server', async () => {
    const config = await configPromise

    expect(config.admin.meta.defaultOGImageType).toBe('off')
    expect(config.admin.components.graphics?.Icon).toBe(`@/${ICON}`)
    expect(clientEntries()).toContain(join(SRC, `${ICON}.tsx`))
  })
})
