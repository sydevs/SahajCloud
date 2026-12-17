/**
 * What the Live Preview panel is pointing at, shared by the fields that move it.
 *
 * Module state, not a ref: the fields hand over **between** tabs, so the mounting
 * instance still sees the outgoing tab's composed URL and would capture it as its
 * own default, restoring a view nobody asked for. What we last composed is what
 * tells a URL we set apart from one Payload resolved.
 *
 * ⚠ **Everything that moves the panel composes through {@link composePanelUrl},
 * never `setURL` directly.** A bare `setURL` from one field is read as a freshly
 * resolved default by the other, which then restores an explanation page over the site.
 */

import { originOf } from '@/lib/utilities/url'

let lastComposedUrl: null | string = null
let serverResolvedUrl: null | string = null

/**
 * Records the provider's current `url`.
 *
 * Any URL none of these fields composed is the server-resolved default, because
 * the provider overwrites `url` whenever the server resolves a new one
 * (`@payloadcms/ui/dist/providers/LivePreview/index.js:100-104`).
 */
export function trackPanelUrl(url: string): void {
  if (url !== lastComposedUrl) serverResolvedUrl = url
}

/** The default: what the panel shows unless one of these fields moved it. */
export function panelDefaultUrl(): null | string {
  return serverResolvedUrl
}

/** Points the panel at a URL of our own, and remembers it as ours. */
export function composePanelUrl(setURL: (url: string) => void, url: string): void {
  lastComposedUrl = url
  setURL(url)
}

/**
 * Points the panel at a root-relative page of this admin's, unless it is showing
 * that one already. Answers whether it moved, which is what a caller owing a
 * restore records.
 *
 * ⚠ **The one way a browser puts a page of ours in the panel** — an explanation
 * (`livePreviewUnavailableUrl`) or a hosted preview (`ADMIN_PREVIEW_PAGES`).
 * `setURL` takes a URL, so the resolve against the admin window happens here, once:
 * at two call sites, two fields could resolve one path against different origins
 * and stop recognising each other's output.
 */
export function composePanelPath(
  setURL: (url: string) => void,
  path: string,
  currentUrl?: null | string,
): boolean {
  const url = new URL(path, window.location.origin).toString()
  // ⚠ A path resolving off this origin is refused, so "a page of ours" holds by
  // construction rather than by each caller checking what it passes: `//host`, a
  // leading backslash and a `javascript:` scheme all resolve elsewhere, and
  // `composeTargetUrl` refuses them for a tab's own `path` the same way.
  if (originOf(url) !== window.location.origin) return false
  if (url === currentUrl) return false

  composePanelUrl(setURL, url)
  return true
}
