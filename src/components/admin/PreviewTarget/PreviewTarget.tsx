'use client'

import type { UIFieldClientComponent } from 'payload'

import { useLivePreviewContext } from '@payloadcms/ui'
import { useEffect, useRef } from 'react'

import {
  composePanelPath,
  composePanelUrl,
  panelDefaultUrl,
  trackPanelUrl,
} from '@/components/admin/helpers/panelUrl'
import type { PreviewTarget as PreviewTargetDeclaration } from '@/fields/previewTargetField'
import { ADMIN_PREVIEW_PAGES, isAdminPreviewPage } from '@/lib/livePreview/adminPages'
import {
  isLivePreviewUnavailableUrl,
  livePreviewUnavailableUrl,
} from '@/lib/livePreview/unavailable'

import { composeTargetUrl } from './composeTargetUrl'

/**
 * Points the Live Preview panel at the view its tab describes, and puts it
 * back when the tab closes. Renders nothing. `previewTargetField` wires it in,
 * and says why a mounted field is the signal.
 */
const PreviewTarget: UIFieldClientComponent = ({ field }) => {
  const target = (field?.admin?.custom as { previewTarget?: PreviewTargetDeclaration } | undefined)
    ?.previewTarget

  const { isLivePreviewEnabled, setIsLivePreviewing, setURL, url } = useLivePreviewContext()

  /**
   * `setURL` is rebuilt on every `url` change, and the unmount cleanup below
   * runs once. Holding the latest one in a ref keeps that cleanup from
   * comparing the restore against a stale `url` — which is exactly the
   * comparison that would drop it.
   */
  const setUrlRef = useRef(setURL)
  useEffect(() => {
    setUrlRef.current = setURL
  })

  /** Whether this instance moved the panel, and so owes it a restore. */
  const repointed = useRef(false)

  useEffect(() => {
    if (!isLivePreviewEnabled || !target?.autoOpen) return
    setIsLivePreviewing(true)
  }, [isLivePreviewEnabled, setIsLivePreviewing, target?.autoOpen])

  useEffect(() => {
    if (!isLivePreviewEnabled || !target?.autoClose) return
    setIsLivePreviewing(false)
  }, [isLivePreviewEnabled, setIsLivePreviewing, target?.autoClose])

  // ⚠ **A data-dependent `livePreview.url` re-resolves mid-edit** and would
  // clobber the repoint on every save, so a targeted global's URL reads
  // `locale` and never `data`. `clients` cannot avoid it — the preview opens
  // the service's own region — so this effect re-applies on every change.
  useEffect(() => {
    // An empty `url` is the provider before it has resolved one. Composing
    // against the last document's default instead is how the panel would end
    // up on another global's origin.
    if (!isLivePreviewEnabled || !target || !url) return

    // The provider overwrites `url` whenever the server-resolved URL changes,
    // so any URL no field of ours composed is the current default —
    // `helpers/panelUrl` holds that answer for every field that moves the
    // panel, and is where a restore reads it back.
    trackPanelUrl(url)

    // A name this admin does not host falls through to the document's own
    // answer: the declaration is synced from SahajAtlasWeb, so an upstream page
    // this build lacks is the expected case, and a branch returning here would
    // leave the panel wherever it already was.
    if (isAdminPreviewPage(target.adminPage)) {
      if (composePanelPath(setURL, ADMIN_PREVIEW_PAGES[target.adminPage], url))
        repointed.current = true
      return
    }

    const resolved = panelDefaultUrl()
    // The document's own refusal outranks a tab's: a service with no atlas is
    // told that on every tab, not that its preview belongs to a tab it lacks.
    if (!resolved || isLivePreviewUnavailableUrl(resolved)) return

    // ⚠ **`unavailable` and `adminPage` are the targets that change the
    // origin**, and `composeTargetUrl` is not asked about either. Each
    // declaration is a name rather than a URL, so it carries no origin and no
    // credential, and it lands on the admin's own origin.
    if (target.unavailable) {
      if (composePanelPath(setURL, livePreviewUnavailableUrl(target.unavailable), url))
        repointed.current = true
      return
    }

    const composed = composeTargetUrl(resolved, target)
    if (!composed || composed === url) return

    repointed.current = true
    composePanelUrl(setURL, composed)
  }, [isLivePreviewEnabled, setURL, target, url])

  useEffect(
    () => () => {
      // Only what this instance moved, and never a falsy URL — `setURL` reads
      // that as "close the panel", and no-ops on an identical one
      // (`@payloadcms/ui/dist/providers/LivePreview/index.js:84-96`).
      const resolved = panelDefaultUrl()
      if (repointed.current && resolved) setUrlRef.current(resolved)
    },
    [],
  )

  return null
}

export default PreviewTarget
