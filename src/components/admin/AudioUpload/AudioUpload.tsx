'use client'

import {
  Banner,
  Upload,
  useConfig,
  useDocumentInfo,
  useFormFields,
  useLivePreviewContext,
} from '@payloadcms/ui'

import { countFramesBeyondDuration } from '@/lib/meditations/framesBeyondDuration'

/** Format a whole-second count as M:SS for the drift banner. */
function formatSeconds(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60)
  const secs = Math.round(totalSeconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

/**
 * Custom Upload component for audio upload collections (Meditations, Songs).
 * Replacing audio means removing it first to reveal native <Upload>'s dropzone,
 * so the remove button stays visible; removal-without-replacement and non-admin
 * replacement are refused by the `restrictUploadToAdmin` hook. It adds an
 * <audio> player, and Meditations-only extras, inert elsewhere: a drift Banner
 * for frame timestamps past the audio length, and auto-hiding under live preview.
 *
 * ⚠ `initialState` must be forwarded, or the Bulk Upload drawer renders an
 * empty box. Nothing marks its absence — see `docs/rules/admin-ui.md`.
 */
export default function AudioUpload() {
  const { data, collectionSlug, initialState } = useDocumentInfo()
  const { isLivePreviewing } = useLivePreviewContext()
  const {
    config: { serverURL },
    getEntityConfig,
  } = useConfig()
  // Subscribe to just `frames` (not all fields) so unrelated keystrokes don't
  // re-render this always-mounted Upload slot.
  const liveFrames = useFormFields(([fields]) => fields?.frames?.value)

  // Hide when live preview is open to maximize space for frame editing
  if (isLivePreviewing) {
    return null
  }

  if (!collectionSlug) return null
  const uploadConfig = getEntityConfig({ collectionSlug })?.upload
  if (!uploadConfig) return null

  const filename = data?.filename as string | undefined
  const virtualUrl = data?.url as string | undefined
  const audioUrl =
    virtualUrl || (filename ? `${serverURL}/api/${collectionSlug}/file/${filename}` : null)

  // Drift detection: `duration` is derived on save (read from the saved doc);
  // `frames` are editable live (read from form state, falling back to the doc).
  const duration = data?.duration
  const framesValue = liveFrames ?? data?.frames
  const framesBeyond = countFramesBeyondDuration(framesValue, duration)

  return (
    <>
      <Upload
        collectionSlug={collectionSlug}
        initialState={initialState}
        uploadConfig={uploadConfig}
      />
      {audioUrl && (
        <audio
          key={audioUrl}
          controls
          src={audioUrl}
          style={{ width: '100%', height: '40px', marginTop: 'calc(var(--base) * -0.5)' }}
        >
          Your browser does not support the audio element.
        </audio>
      )}
      {framesBeyond > 0 && typeof duration === 'number' && (
        <Banner type="error">
          {framesBeyond} frame{framesBeyond === 1 ? '' : 's'} fall beyond the audio length (
          {formatSeconds(duration)}). Review the timestamps in the Video tab.
        </Banner>
      )}
    </>
  )
}
