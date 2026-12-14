/**
 * Storage module barrel export
 *
 * Provides Cloudflare-native storage adapters and URL field factories
 * for PayloadCMS upload collections.
 */

// Storage plugin (default export). `STORAGE_BACKENDS` is the slug registry its
// one `collections` map derives from.
export { storagePlugin, STORAGE_BACKENDS } from './storagePlugin'

// Upload size ceilings. The 413 naming them is `@/plugins/uploadErrors`
export {
  UPLOAD_FILE_SIZE_LIMIT,
  UPLOAD_REQUEST_SIZE_LIMIT,
  UPLOAD_SIZE_LIMIT_MESSAGE,
} from './uploadValidation'

// Storage adapters
export { getCloudflareImagesUrl } from './cloudflareImagesAdapter'
export { getCloudflareStreamMp4Url } from './cloudflareStreamAdapter'
export { getR2Url } from './r2NativeAdapter'
