/**
 * Storage module barrel export
 *
 * The plugin, the upload ceilings, and the public URL of a stored object.
 */

// `STORAGE_BACKENDS` is the slug registry the plugin's one `collections` map
// derives from.
export { storagePlugin, STORAGE_BACKENDS } from './storagePlugin'

// Upload size ceilings. The 413 naming them is `@/plugins/uploadErrors`
export {
  UPLOAD_FILE_SIZE_LIMIT,
  UPLOAD_REQUEST_SIZE_LIMIT,
  UPLOAD_SIZE_LIMIT_MESSAGE,
} from './uploadValidation'

// The public URL of a stored object
export { getCloudflareImagesUrl } from './cloudflareImagesAdapter'
export { getCloudflareStreamMp4Url } from './cloudflareStreamAdapter'
export { getR2Url } from './r2NativeAdapter'
