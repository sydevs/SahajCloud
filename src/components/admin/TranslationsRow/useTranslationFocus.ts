'use client'

import { useLivePreviewContext } from '@payloadcms/ui'
import { useCallback, useEffect, useRef, useState } from 'react'

import {
  TRANSLATION_FOCUS_MESSAGE,
  TRANSLATION_FOCUS_RESULT_MESSAGE,
} from '@/lib/livePreview/translationPreview'

import { previewOrigin } from './focusTarget'

/**
 * Tells the Live Preview frame which translation is being edited, and hears back whether it is on
 * screen. Posts to the frame's own origin only, and only that window's answer counts. A preview
 * that marks nothing never answers, so `absent` names a key only when a preview counted none.
 */
export function useTranslationFocus(): {
  absent: null | string
  focus: (key: null | string) => void
} {
  const { iframeRef, isLivePreviewing, url } = useLivePreviewContext()
  const [absent, setAbsent] = useState<null | string>(null)
  const sent = useRef<null | string>(null)
  const origin =
    isLivePreviewing && typeof window !== 'undefined'
      ? previewOrigin(url, window.location.origin)
      : null

  useEffect(() => {
    if (!origin) return

    const onMessage = (event: MessageEvent) => {
      const message = event.data as { count?: unknown; key?: unknown; type?: unknown } | null

      if (event.origin !== origin || event.source !== iframeRef.current?.contentWindow) return
      if (message?.type !== TRANSLATION_FOCUS_RESULT_MESSAGE || message.key !== sent.current) return

      setAbsent(message.count === 0 ? sent.current : null)
    }

    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [iframeRef, origin])

  const focus = useCallback(
    (key: null | string) => {
      sent.current = key
      setAbsent(null)
      if (origin)
        iframeRef.current?.contentWindow?.postMessage(
          { key, type: TRANSLATION_FOCUS_MESSAGE },
          origin,
        )
    },
    [iframeRef, origin],
  )

  return { absent, focus }
}
