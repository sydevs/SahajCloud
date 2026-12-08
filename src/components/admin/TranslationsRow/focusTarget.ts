/** Pure so each refusal is testable without a browser: `previewOrigin` picks the only origin a key is posted to. */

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
