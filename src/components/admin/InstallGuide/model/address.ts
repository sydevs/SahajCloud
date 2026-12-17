import type { Notice, PlatformId, TrackId } from '../steps/steps'

import { isValidWixPrefix } from '@/lib/atlas/wixPrefix'
import { siteHosts } from '@/lib/clients/site'

/**
 * What a site's own address already tells us, before anything is installed.
 *
 * Each answers a question the volunteer would otherwise only discover at the
 * end — a claim refused for an undeclared domain, a free Wix site that cannot
 * run the element — and all are read off the address as it is typed. There is
 * deliberately no server-side detection: a guess about somebody's hosting that
 * turns out wrong is worse than asking.
 *
 * `savedDomain` is the domain the website had when the tab opened. Its key works
 * on that domain alone, so an address on another one moves the whole install there — which deserves a warning, not silence.
 */
export function hostHints(args: {
  address: AtlasAddress
  platform: PlatformId
  trackId: TrackId | null
  savedDomain?: string | null
}): Notice[] {
  const { address, platform, trackId, savedDomain } = args
  const host = address.host?.toLowerCase()
  if (!host) return []
  const hints: Notice[] = []
  const under = (domain: string) => host === domain || host.endsWith(`.${domain}`)

  const saved = siteHosts(savedDomain)
  if (saved.length > 0 && !saved.includes(host)) {
    hints.push({
      tone: 'warning',
      title: `This moves your map to ${host}`,
      text: `The map will only load on ${host} from now on. A second website needs its own entry in Websites / Apps, which an admin can add.`,
    })
  }

  if (!address.secure) {
    hints.push({
      tone: 'warning',
      title: 'Use the address that starts with https',
      text: 'Search engines link to the secure (https) version of your page. Use it if your site has one.',
    })
  }

  if (platform === 'wix' && under('wixsite.com')) {
    hints.push({
      tone: 'warning',
      title: 'This is a free Wix address',
      text: 'The map needs Wix Premium and your own domain name. Until the site has both, use Iframe only.',
      action: { label: 'Switch to Iframe only', to: 'iframe' },
    })
  }

  if (platform === 'wordpress' && under('wordpress.com') && trackId !== 'wp-com') {
    hints.push({
      title: 'This is a WordPress.com site',
      text: 'The steps for WordPress.com are slightly different.',
      action: { label: 'Switch to WordPress.com', to: 'wp-com' },
    })
  }

  return hints
}

/** The atlas address as the tab uses it, read off whatever the volunteer pasted. */
export interface AtlasAddress {
  /**
   * The page's path, or `null` while there is a problem. This is what reports
   * are matched on and what the steps name, so a whole URL and a bare path for
   * the same page give the same answer.
   */
  path: string | null
  /**
   * The site's host, or `null` until the input parses as a web address — kept
   * through a path problem, so a free Wix address is named as one.
   */
  host: string | null
  /** Whether the address is https — the only scheme a canonical URL is built with. */
  secure: boolean
  problem: string | null
}

/**
 * Read the atlas address out of a whole URL, with or without its scheme.
 *
 * ⚠ **The domain is required.** A volunteer copies the address bar, so a whole
 * URL is what they have — and the host is what `hostHints` reads to warn about
 * an undeclared domain or a free Wix site before anything has reported. Reports
 * are matched on the path and that host (`reportedMountsFor`).
 *
 * ⚠ **The query survives only on the home page**, where it *is* the page: a
 * WordPress plain permalink is `/?p=42`. Anywhere else it is tracking noise
 * copied with the address.
 *
 * ⚠ **A Wix or Squarespace address is one lowercase segment** (`oneLevel`). A
 * Wix router prefix is exactly that, and a Squarespace URL slug takes no slash
 * and no capital, so any other address could never be the page the steps build.
 *
 * ⚠ **On Wix the router prefix *is* this path, and must stay the claimed
 * mount's.** The route endpoint decides whether a page is self-canonical by
 * comparing hosts, trusting that the router sits at the mount the client
 * designated — so the tab reopens on the saved address (`site`) rather than
 * an empty field.
 */
export function readAtlasAddress(
  input: string,
  options: {
    /**
     * The platform whose address is one lowercase word after the domain — a Wix
     * router prefix, a Squarespace URL slug — named for the message.
     */
    oneLevel?: string
  } = {},
): AtlasAddress {
  const trimmed = input.trim()
  const fail = (problem: string, url?: URL): AtlasAddress => ({
    path: null,
    host: url?.hostname ?? null,
    secure: url?.protocol === 'https:',
    problem,
  })
  if (trimmed === '') return fail('Paste the address of the page that will show the atlas.')

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
  const bare = trimmed.replace(/^\/+/, '')
  const looksLikeHost = !hasScheme && !trimmed.startsWith('/') && /^[^/?#]+\.[^/?#]+/.test(bare)
  if (!hasScheme && !looksLikeHost) {
    return fail('Paste the whole address, with your domain — such as https://yoursite.org/classes.')
  }
  const url = URL.parse(hasScheme ? trimmed : `https://${bare}`)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname) {
    return fail('That does not look like a web address. Copy it from your browser’s address bar.')
  }

  const host = url.hostname
  const segments = url.pathname.split('/').filter(Boolean)
  const query = segments.length === 0 && url.search.length > 1 ? url.search : ''

  if (segments.length === 0 && query === '') {
    return fail(
      'That is your site’s home page. The atlas needs a page of its own, such as /classes.',
      url,
    )
  }

  const { oneLevel } = options
  if (oneLevel) {
    if (segments.length !== 1) {
      return fail(
        `On ${oneLevel}, the atlas page must come straight after your domain, like /classes — not inside another page.`,
        url,
      )
    }
    if (!isValidWixPrefix(segments[0])) {
      return fail(
        `On ${oneLevel}, use lowercase letters, numbers and hyphens only, like /free-classes.`,
        url,
      )
    }
  }

  return {
    path: `/${segments.join('/')}${query}`,
    host,
    secure: url.protocol === 'https:',
    problem: null,
  }
}
