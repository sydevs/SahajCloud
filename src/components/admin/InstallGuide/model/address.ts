import type { Notice, TrackId } from '../steps/trackMeta'

import { isValidWixPrefix } from '@/lib/atlas/wixPrefix'
import type { Platform } from '@/lib/clients/site'
import { siteHosts, TRACKS } from '@/lib/clients/site'

import { PLATFORM_LABELS } from '../steps/trackMeta'

/** The platforms whose atlas address is one lowercase word after the domain. */
const ONE_LEVEL_PLATFORMS: Platform[] = ['wix', 'squarespace']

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
  trackId: TrackId
  savedDomain?: string | null
}): Notice[] {
  const { address, trackId, savedDomain } = args
  const { platform } = TRACKS[trackId]
  const host = address.host?.toLowerCase()
  if (!host) return []
  const hints: Notice[] = []
  const under = (domain: string) => host === domain || host.endsWith(`.${domain}`)

  const saved = siteHosts(savedDomain)
  if (saved.length > 0 && !saved.includes(host)) {
    hints.push({
      tone: 'warning',
      title: `This moves your map to ${host}`,
      text: `The map will then work only on ${host}. For a second website, ask an admin to add another entry.`,
    })
  }

  if (!address.secure) {
    hints.push({
      tone: 'warning',
      title: 'Use the address that starts with https',
      text: 'If your site has one, search engines will link to it.',
    })
  }

  if (platform === 'wix' && under('wixsite.com')) {
    hints.push({
      tone: 'warning',
      title: 'This is a free Wix address',
      text: 'The map needs Wix Premium and your own domain. Until you have both, use Iframe only.',
      action: { label: 'Switch to Iframe only', to: 'iframe' },
    })
  }

  if (platform === 'wordpress' && under('wordpress.com') && trackId !== 'wp-com') {
    hints.push({
      title: 'This is a WordPress.com site',
      text: 'Its steps are slightly different.',
      action: { label: 'Switch to WordPress.com', to: 'wp-com' },
    })
  }

  return hints
}

/** The atlas address as the tab uses it, read off whatever the volunteer pasted. */
interface AtlasAddress {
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
 * ⚠ **The domain is required**: it is what `hostHints` reads to warn about a free Wix site before
 * anything has reported. ⚠ **On Wix the router prefix *is* this path, and must stay the claimed
 * mount's** — the route endpoint trusts that the router sits at the mount the client designated —
 * so the tab reopens on the saved address (`site`).
 */
export function readAtlasAddress(input: string, trackId?: TrackId): AtlasAddress {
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
    return fail('Paste the whole address, such as https://yoursite.org/classes.')
  }
  const url = URL.parse(hasScheme ? trimmed : `https://${bare}`)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname) {
    return fail('That does not look like a web address. Copy it from your browser.')
  }

  const host = url.hostname
  const segments = url.pathname.split('/').filter(Boolean)
  // ⚠ **The query survives only on the home page**, where it *is* the page: a
  // WordPress plain permalink is `/?p=42`. Anywhere else it is tracking noise
  // copied with the address.
  const query = segments.length === 0 && url.search.length > 1 ? url.search : ''

  if (segments.length === 0 && query === '') {
    return fail(
      'That is your site’s home page. The atlas needs a page of its own, such as /classes.',
      url,
    )
  }

  // ⚠ **A Wix or Squarespace address is one lowercase segment.** A Wix router
  // prefix is exactly that, and a Squarespace URL slug takes no slash and no
  // capital, so any other address could never be the page the steps build.
  const platform = trackId ? TRACKS[trackId].platform : undefined
  const oneLevel =
    platform && ONE_LEVEL_PLATFORMS.includes(platform) ? PLATFORM_LABELS[platform] : null
  if (oneLevel) {
    if (segments.length !== 1) {
      return fail(`On ${oneLevel}, use one word after your domain, like /classes.`, url)
    }
    if (!isValidWixPrefix(segments[0])) {
      return fail(
        `On ${oneLevel}, use only lowercase letters, numbers and hyphens, like /free-classes.`,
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
