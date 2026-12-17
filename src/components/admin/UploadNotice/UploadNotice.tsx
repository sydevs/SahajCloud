'use client'

import { Spinner, useFormFields, useFormProcessing, useTranslation } from '@payloadcms/ui'

/**
 * The feedback a multipart save does not give: between submit and the response
 * the button fades and nothing else changes, so a large file on a slow
 * connection reads as a frozen page (#888).
 */
function UploadNotice() {
  const processing = useFormProcessing()
  const pendingFile = useFormFields(([fields]) => fields?.file?.value)
  const { t } = useTranslation()

  // `useFormProcessing()` alone is not the signal: it is equally true of a save
  // posting no file, and `data-form-ready` is also false while the form
  // initializes. Payload's `<Upload>` writes the staged `File` to form state's
  // `file` path, so the two together mean bytes are in flight.
  if (!processing || !(pendingFile instanceof File)) return null

  // `general:uploading` is Payload's own bulk-upload key, so it is translated in
  // every locale the admin ships — #888 was reported from a Czech panel.
  return <Spinner loadingText={t('general:uploading')} size="sm" />
}

export default UploadNotice
