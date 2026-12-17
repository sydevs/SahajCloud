/**
 * Why a live-preview panel has no page to show.
 *
 * Each value is explained by `src/app/(frontend)/live-preview-unavailable`; one added here and
 * not there falls back to a generic message rather than breaking. The two halves below say which
 * caller pointed the panel there: the server resolves a {@link ServerResolvedReason} into
 * `admin.livePreview.url`; a tab declaration or the watchdog composes a {@link PanelComposedReason}.
 *
 * ⚠ **The halves must stay disjoint**, which `live-preview-unavailable.spec.ts` pins.
 * `helpers/panelUrl` tells a composed URL from a resolved one by its text alone, so a reason from
 * both sides makes the two byte-identical, and the server's explanation is taken for ours.
 */

/** Resolved on the server, where `livePreviewUrl` has no page to point at. */
export type ServerResolvedReason =
  'no-atlas-role' | 'no-classes' | 'no-key' | 'no-path' | 'no-region' | 'not-reviewable'

/** Composed in the browser, by a tab's declaration or by the watchdog. */
export type PanelComposedReason = 'atlas-tab-only' | 'preview-unreachable'

export type LivePreviewUnavailableReason = PanelComposedReason | ServerResolvedReason

const UNAVAILABLE_PATH = '/live-preview-unavailable'

/** Whether a resolved panel URL is already an explanation, absolute or not. */
export function isLivePreviewUnavailableUrl(url: string): boolean {
  return URL.parse(url, 'http://relative.invalid')?.pathname === UNAVAILABLE_PATH
}

/**
 * The URL to point the Live Preview panel at when there is no page to show.
 *
 * ⚠ **Never return `null` from `admin.livePreview.url` instead of calling
 * this.** A falsy URL makes Payload close the panel *and* persist
 * `editViewType: 'default'` as that editor's preference, so preview is off the
 * next time they open any document of that collection. See the page's own
 * docblock for the full reasoning.
 */
export function livePreviewUnavailableUrl(reason: LivePreviewUnavailableReason): string {
  // ⚠ **Root-relative, not absolute.** Payload's `formatAbsoluteURL` resolves it against the
  // admin window, so it is `'self'` by construction and the CSP `frame-src` admits it everywhere.
  //
  // An absolute `SAHAJCLOUD_URL` did not survive a Railway PR preview, which inherits the shared
  // production value: the iframe pointed cross-origin from a `pr-<n>` host and was refused.
  return `${UNAVAILABLE_PATH}?reason=${reason}`
}
