import type { Config } from 'payload'

import { appendDocumentControl } from '@/lib/admin/documentControls'

/** The import-map path Payload mounts; also what the coverage spec looks for. */
export const UPLOAD_NOTICE = '@/components/admin/UploadNotice'

/**
 * Gives every upload collection the uploading notice, so a new one cannot ship
 * without feedback during a multipart save (#888). Keyed on `collection.upload`
 * rather than `STORAGE_BACKENDS`, so a new collection needs no wiring.
 *
 * ⚠ `storagePlugin` applies this **above** its `cloudStoragePlugin` call, so it
 * needs no Cloudflare credentials and ignores `enabled`: local dev, the test
 * suite and `migrate:create` all post a file with no adapter at all.
 *
 * ⚠ **Not the `edit.Upload` slot**, which *replaces* Payload's upload box: a
 * collection with its own — `AudioUpload` today — would be skipped.
 */
export const withUploadNotice = (config: Config): Config =>
  appendDocumentControl(config, {
    collections: (collection) => Boolean(collection.upload),
    component: UPLOAD_NOTICE,
  })
