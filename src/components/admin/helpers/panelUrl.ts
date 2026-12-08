/**
 * What the Live Preview panel is pointing at, shared by the fields that move it.
 *
 * The panel is one per document view, and so is this. It is module state rather
 * than refs because the fields hand over **between** tabs: switching tabs
 * unmounts one instance and mounts the next, and the mounting one reads the URL
 * from the render it was mounted in — still the old tab's composed URL, since
 * the outgoing instance's restore has not re-rendered the provider yet. A
 * per-instance ref therefore captures that as its "default" and restores a view
 * nobody asked for on the way out. Remembering what we last composed, for all of
 * them, is what tells a URL we set apart from one Payload resolved.
 *
 * ⚠ **Everything that moves the panel composes through {@link composePanelUrl},
 * not through `setURL` directly.** `PreviewTarget` repoints per tab and
 * `LivePreviewNotice` repoints when the page never answers; a bare `setURL` from
 * either is read as a freshly resolved default by the other, which then restores
 * an explanation page in place of the site.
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
 * Points the panel at a root-relative page of this admin's, unless it is
 * showing that one already. Answers whether it moved, which is what a caller
 * owing a restore records.
 *
 * ⚠ **The one way a browser puts a page of ours in the panel** — an
 * explanation (`livePreviewUnavailableUrl`) or a hosted preview
 * (`ADMIN_PREVIEW_PAGES`). `setURL` takes a URL, so the resolve against the
 * admin window happens here, once: at two call sites, two fields could resolve
 * the same path against different origins and stop recognising each other's
 * output, and neither could reach `setURL` without {@link composePanelUrl}
 * recording it.
 *
 * ⚠ **A path that resolves off this origin is refused**, so "a page of ours"
 * holds by construction rather than by each caller checking what it passes —
 * `//host`, a leading backslash and a `javascript:` scheme all resolve
 * elsewhere, as `composeTargetUrl` refuses them for a tab's own `path`.
 */
export function composePanelPath(
  setURL: (url: string) => void,
  path: string,
  currentUrl?: null | string,
): boolean {
  const url = new URL(path, window.location.origin).toString()
  if (originOf(url) !== window.location.origin) return false
  if (url === currentUrl) return false

  composePanelUrl(setURL, url)
  return true
}
