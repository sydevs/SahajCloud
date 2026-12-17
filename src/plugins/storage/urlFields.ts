import type { CollectionSlug, Field, FieldHook } from 'payload'

import { virtualFieldInputs } from '@/plugins/virtualFields'

import { getCloudflareImagesUrl } from './cloudflareImagesAdapter'
import {
  getCloudflareStreamHlsUrl,
  getCloudflareStreamMp4Url,
  getCloudflareStreamThumbnailUrl,
} from './cloudflareStreamAdapter'
import { getMimeCategory } from './mimeUtils'
import { getR2Url } from './r2NativeAdapter'

/** Get local PayloadCMS fallback URL for development */
const getLocalFallbackUrl = (collection: CollectionSlug, filename: string): string =>
  `/api/${collection}/file/${filename}`

// --- Types ---

/** Storage adapter type for URL generation */
type StorageAdapter = 'cloudflare-images' | 'r2'

/** Options for creating a virtual URL field */
interface VirtualUrlFieldOptions {
  /** The collection slug (used for development fallback URL) */
  collection: CollectionSlug
  /**
   * Storage adapter type
   * - cloudflare-images: Uses CLOUDFLARE_IMAGES_DELIVERY_URL
   * - r2: Uses CLOUDFLARE_R2_DELIVERY_URL
   */
  adapter: StorageAdapter
}

/** Options for creating a preview URL field */
interface PreviewUrlFieldOptions {
  /** The collection slug (used for development fallback URL) */
  collection: CollectionSlug
  /** Width for thumbnail transformation (default: 320) */
  width?: number
  /** Height for thumbnail transformation (default: 320) */
  height?: number
  /** Field name containing the full file URL for fallback link (default: 'url') */
  fileUrlField?: string
}

/** Options for creating a mixed media URL field (images, videos, and other files) */
interface MixedMediaUrlFieldOptions {
  /** The collection slug (used for development fallback URL) */
  collection: CollectionSlug
}

/** Options for the video-only virtual URL fields (`hlsUrlField`, `mp4UrlField`). */
interface VideoUrlFieldOptions {
  /** The collection slug (used for development fallback URL) */
  collection: CollectionSlug
}

/**
 * A virtual `url` field for a single-storage upload collection: the Cloudflare
 * CDN URL, falling back to Payload's static file route where the backend is
 * unconfigured.
 */
export const virtualUrlField = (options: VirtualUrlFieldOptions): Field => {
  const { collection, adapter } = options

  const afterReadHook: FieldHook = ({ data }) => {
    if (!data?.filename) return undefined

    if (adapter === 'cloudflare-images') {
      return getCloudflareImagesUrl(data.filename) ?? getLocalFallbackUrl(collection, data.filename)
    }

    // R2 Storage - falls back to PayloadCMS-generated URL
    return getR2Url(data.filename) ?? data?.url
  }

  return {
    name: 'url',
    type: 'text',
    virtual: true,
    custom: virtualFieldInputs('filename'),
    hooks: {
      afterRead: [afterReadHook],
    },
    admin: { hidden: true },
  }
}

/**
 * A virtual `previewUrl` field: a Cloudflare Images variant at `width`×`height`
 * for an image, the Cloudflare Stream thumbnail endpoint for a video.
 */
export const previewUrlField = (options: PreviewUrlFieldOptions): Field => {
  const { collection, width = 320, height = 320, fileUrlField = 'url' } = options

  const afterReadHook: FieldHook = ({ data }) => {
    if (!data?.filename) return undefined

    if (data.mimeType?.startsWith('video/')) {
      // Undefined when Cloudflare Stream is unconfigured. FrameThumbnail then falls back to
      // <video>; the PreviewUrlThumbnailCell wired below does not.
      return getCloudflareStreamThumbnailUrl(data.filename, height) ?? undefined
    }

    if (data.mimeType?.startsWith('image/')) {
      const variant = `format=auto,width=${width},height=${height},fit=cover`
      return (
        getCloudflareImagesUrl(data.filename, variant) ??
        getLocalFallbackUrl(collection, data.filename)
      )
    }

    // Fallback for unknown MIME types
    return getLocalFallbackUrl(collection, data.filename)
  }

  return {
    name: 'previewUrl',
    type: 'text',
    virtual: true,
    custom: virtualFieldInputs('filename', 'mimeType'),
    hooks: {
      afterRead: [afterReadHook],
    },
    admin: {
      hidden: true,
      components: {
        Cell: {
          path: '@/components/admin/ThumbnailCell/PreviewUrlThumbnailCell',
          serverProps: { fileUrlField },
        },
      },
    },
  }
}

/**
 * A virtual `url` field for a mixed-media collection, carrying the downloadable
 * file: the full-resolution Cloudflare Images URL for an image, the Stream MP4
 * download for a video, the R2 object for anything else.
 */
export const mixedMediaUrlField = (options: MixedMediaUrlFieldOptions): Field => {
  const { collection } = options

  const afterReadHook: FieldHook = ({ data }) => {
    if (!data?.filename) return undefined

    const category = getMimeCategory(data.mimeType)

    if (category === 'video') {
      // Return the HLS manifest URL. HLS is available as soon as the video
      // finishes transcoding, unlike the MP4 download which 404s until the
      // Stream webhook enables downloads (`mp4Url` exposes that separately).
      return (
        getCloudflareStreamHlsUrl(data.filename) ?? getLocalFallbackUrl(collection, data.filename)
      )
    }

    if (category === 'image') {
      return getCloudflareImagesUrl(data.filename) ?? getLocalFallbackUrl(collection, data.filename)
    }

    // 'other' category (PDFs, audio, etc.) - use R2 URL or local fallback
    return getR2Url(data.filename) ?? getLocalFallbackUrl(collection, data.filename)
  }

  return {
    name: 'url',
    type: 'text',
    virtual: true,
    custom: virtualFieldInputs('filename', 'mimeType'),
    hooks: {
      afterRead: [afterReadHook],
    },
    admin: { hidden: true },
  }
}

/**
 * Creates a virtual HLS streaming URL field (`hlsUrl`).
 *
 * Returns the HLS manifest URL for video content, null otherwise. Mount on
 * every collection that exposes a video URL.
 */
export const hlsUrlField = (options: VideoUrlFieldOptions): Field => {
  const { collection } = options

  const afterReadHook: FieldHook = ({ data }) => {
    if (!data?.filename) return undefined

    const category = getMimeCategory(data.mimeType)

    if (category === 'video') {
      return (
        getCloudflareStreamHlsUrl(data.filename) ?? getLocalFallbackUrl(collection, data.filename)
      )
    }

    return null
  }

  return {
    name: 'hlsUrl',
    type: 'text',
    virtual: true,
    custom: virtualFieldInputs('filename', 'mimeType'),
    hooks: {
      afterRead: [afterReadHook],
    },
    admin: { hidden: true },
  }
}

/**
 * Creates a virtual MP4 download URL field (`mp4Url`).
 *
 * Returns the Cloudflare Stream MP4 download URL for video content, null
 * otherwise. Mount alongside `hlsUrlField` so consumers have a uniform name
 * for the MP4 across `videos` and mixed-media collections like `frames` and
 * `files` (where `url` is the generic file URL — image / R2 / MP4 by MIME).
 */
export const mp4UrlField = (options: VideoUrlFieldOptions): Field => {
  const { collection } = options

  const afterReadHook: FieldHook = ({ data }) => {
    if (!data?.filename) return undefined

    const category = getMimeCategory(data.mimeType)

    if (category === 'video') {
      return (
        getCloudflareStreamMp4Url(data.filename) ?? getLocalFallbackUrl(collection, data.filename)
      )
    }

    return null
  }

  return {
    name: 'mp4Url',
    type: 'text',
    virtual: true,
    custom: virtualFieldInputs('filename', 'mimeType'),
    hooks: {
      afterRead: [afterReadHook],
    },
    admin: { hidden: true },
  }
}
