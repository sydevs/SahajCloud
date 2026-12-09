/** Pure so each refusal is testable without a browser: `previewOrigin` picks the only origin a key is posted to. */

/** The preview frame's origin, or `null` while the panel has no URL to post to. */
export function previewOrigin(url: unknown, base: string): null | string {
  if (typeof url !== 'string' || !url) return null

  return URL.parse(url, base)?.origin ?? null
}
