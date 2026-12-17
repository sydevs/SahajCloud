'use client'

import type { LivePreviewURLType } from 'payload'

import { useLivePreviewContext } from '@payloadcms/ui'
import { useEffect, useRef } from 'react'

import { composePanelPath } from '@/components/admin/helpers/panelUrl'
import {
  isLivePreviewUnavailableUrl,
  livePreviewUnavailableUrl,
} from '@/lib/livePreview/unavailable'

/**
 * How long the panel waits to hear from the page before it says so.
 *
 * It has to clear a cold boot plus the preview token's verification, and
 * over-waiting only delays an explanation while under-waiting replaces a
 * working page with one.
 */
export const PREVIEW_SILENCE_MS = 12_000

/** A panel already explaining itself needs no second explanation. */
const watchable = (url: LivePreviewURLType): boolean =>
  Boolean(url && !isLivePreviewUnavailableUrl(url))

/**
 * Says why a live-preview panel is blank, in place of the blank rectangle.
 *
 * A frame that never completes Payload's handshake — an ad blocker, a network block, a consumer
 * site that is down — is one nobody can see into, so the panel is pointed at the explanation page
 * instead. That costs the live page until a reload: {@link PREVIEW_SILENCE_MS} is sized for it.
 */
function LivePreviewNotice() {
  const { appIsReady, iframeRef, isLivePreviewing, previewWindowType, setAppIsReady, setURL, url } =
    useLivePreviewContext()

  const clearedFor = useRef(url)

  /**
   * ⚠ **Payload clears `appIsReady` for an address it was asked to show, not one the server
   * resolved.** `setURL` clears it (`@payloadcms/ui/dist/providers/LivePreview/index.js:91-103`),
   * but a save's re-resolved URL arrives through the raw state setter beside it (`:107-111`), so
   * a frame that spoke once would vouch for every later address.
   */
  useEffect(() => {
    if (clearedFor.current === url) return
    clearedFor.current = url
    // A popup is not reloaded by an address change, so nothing would re-arm it.
    if (watchable(url) && appIsReady && previewWindowType === 'iframe') setAppIsReady(false)
  }, [appIsReady, previewWindowType, setAppIsReady, url])

  useEffect(() => {
    if (!watchable(url) || !isLivePreviewing || appIsReady) return
    // A popup leaves no frame to watch, and repointing the panel is not its
    // remedy.
    if (previewWindowType !== 'iframe') return

    // ⚠ **Restarted by each `load`**, so the budget bounds silence from a frame
    // that has settled rather than the whole load: a slow network buys itself
    // more time instead of being called blocked. A blocked frame may fire no
    // `load` at all, which is the case this clock is for.
    const frame = iframeRef?.current
    let timer: ReturnType<typeof setTimeout>
    const wait = () => {
      clearTimeout(timer)
      timer = setTimeout(
        () => composePanelPath(setURL, livePreviewUnavailableUrl('preview-unreachable')),
        PREVIEW_SILENCE_MS,
      )
    }

    wait()
    frame?.addEventListener('load', wait)

    return () => {
      clearTimeout(timer)
      frame?.removeEventListener('load', wait)
    }
  }, [appIsReady, iframeRef, isLivePreviewing, previewWindowType, setURL, url])

  return null
}

export default LivePreviewNotice
