/**
 * Where a row's focus message goes, and what it names: the two halves of
 * `postMessage({ key }, origin)`.
 *
 * Pure so each refusal is pinned without a browser — `previewOrigin` decides
 * the one origin a translation key is ever posted to.
 */

/**
 * The key a preview marks a string with (`@/lib/livePreview/translationPreview`):
 * the dotted path a site reads it at, which is also the field's own data path.
 */
export function translationKey(name: string, parentGroup: null | string, key: string): string {
  return parentGroup ? `${parentGroup}.${name}.${key}` : `${name}.${key}`
}

/** The preview frame's origin, or `null` while the panel has no URL to post to. */
export function previewOrigin(url: unknown, base: string): null | string {
  if (typeof url !== 'string' || !url) return null

  return URL.parse(url, base)?.origin ?? null
}
