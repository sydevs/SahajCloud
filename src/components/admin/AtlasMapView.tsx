import type { AdminViewServerProps } from 'payload'

import { DefaultTemplate } from '@payloadcms/next/templates'
import { SetStepNav } from '@payloadcms/ui'

import { requireAdminAccess } from './helpers/requireAdminAccess'

/**
 * Custom admin view (registered as `admin.components.views.map`) that
 * embeds the Sahaj Atlas map full-height inside the default admin chrome.
 *
 * The documented iframe embed (SahajAtlasWeb `docs/embedding.md`, "Embedding in
 * an iframe"), not the `auto.js` script: the script would write its `?atlas=`
 * route onto the admin's own URL and inject the widget's styles into Payload's
 * document. The frame needs no `?key=`, because the standalone build falls back
 * to its own published key.
 */
export default function AtlasMapView({
  initPageResult,
  params,
  searchParams,
}: AdminViewServerProps) {
  requireAdminAccess(initPageResult)

  const { req, visibleEntities, permissions, locale } = initPageResult
  const { payload } = req

  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={locale}
      params={params}
      payload={payload}
      permissions={permissions}
      searchParams={searchParams}
      user={req.user ?? undefined}
      visibleEntities={visibleEntities}
    >
      <SetStepNav nav={[{ label: 'Public Map' }]} />
      <iframe
        // ⚠ Each of these fails silently when left out: the map's "find my
        // location", Copy link and Share (`docs/embedding.md`, Permissions Policy).
        allow="geolocation; clipboard-write; web-share"
        src={process.env.SAHAJATLAS_URL}
        style={{ width: '100%', height: 'calc(100dvh - 5.5rem)', border: 0, display: 'block' }}
        title="Sahaj Atlas Map"
      />
    </DefaultTemplate>
  )
}
