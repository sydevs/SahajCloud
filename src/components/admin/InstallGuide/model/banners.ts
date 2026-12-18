import type { InstallModel, InstallSituation } from './installModel'

import type { ClaimResult, VerifyEmbedResponse } from '@/collections/Clients/endpoints/verifyEmbed'
import type { InfoBannerType } from '@/components/admin/InfoBanner/InfoBanner'
import { formatEmbedBox, MIN_EMBED_BOX } from '@/lib/clients/site'
import type { VerifiedEmbed } from '@/lib/clients/verification'

import { SIZING_HELP } from '../steps/trackMeta'

/**
 * What a volunteer is told about an element too small for the inline atlas. No step owns it.
 *
 * Both floors are quoted because the marker carries the box and not which of the two it missed;
 * the height counts only where the page cannot let the element grow. It names no fix —
 * `SIZING_HELP`, at the foot of the tab, is where a volunteer acts.
 */
export function sizeWarningFor(box: NonNullable<VerifiedEmbed['tooSmall']>): string {
  return (
    `The map is ${formatEmbedBox(box)} pixels on your page. It needs at least ` +
    `${MIN_EMBED_BOX} pixels.`
  )
}

/**
 * A banner about an install: its colour, its title, and one or two sentences.
 *
 * ⚠ **`anchor` and `linkLive` are what the banner points at, never how a surface draws it.**
 * The Install tab and the edit form both show these banners, and the section an anchor names is
 * on the tab — so a href is the surface's own composition and `InstallBanners` owns it. A table
 * that spelled one would be right in one place and broken in the other.
 */
export interface BannerContent {
  type: InfoBannerType
  title: string
  /** Absent where the title says it all. */
  text?: string
  /** The section of the Install tab this banner's words lead to, and the words of the link. */
  anchor?: { id: string; label: string }
  /** Set where the headline names the verified page, which only a surface holding it can link. */
  linkLive?: true
}

/** The headline for a box too small to browse in, on the tab and on the Check button's banner. */
const NO_ROOM_TITLE = 'Live, but too small to use'

/** Every banner about the box leads to the one section that says what to do, by its own name. */
const SIZING_LINK = { id: SIZING_HELP.anchor, label: SIZING_HELP.title }

/**
 * What the tab says and how it counts, one row per situation — the whole vocabulary, with nothing
 * patched after it. `live` is a confirmed install, `settled` lets the poll stop, and `healthy`
 * raises nothing outside the tab.
 *
 * ⚠ **A row owns every banner its situation shows, the second one included.** The measured box
 * belongs under a headline that does not carry it and inside one that does, so how many banners
 * show is this table's answer and never a condition in the view.
 */
export const SITUATIONS: Record<
  InstallSituation,
  {
    live: boolean
    settled: boolean
    healthy: boolean
    banners: (model: InstallModel) => BannerContent[]
  }
> = {
  // No positional words in any row: the edit form shows these banners too, where "below" names
  // nothing. What to go and do is the surface's own control.
  waiting: {
    live: false,
    settled: false,
    healthy: false,
    banners: () => [
      {
        type: 'default',
        title: 'Not installed yet',
        text: 'Follow the install steps. We will know as soon as someone opens the map.',
      },
    ],
  },
  quiet: {
    live: false,
    settled: false,
    healthy: false,
    banners: ({ lastSeen }) => [
      {
        type: 'warning',
        title: `No one has opened the map in your app since ${lastSeen}`,
        text: 'Open it in your app to see if it still works. This message then goes away.',
      },
    ],
  },
  seen: {
    live: false,
    settled: false,
    healthy: false,
    banners: () => [
      { type: 'default', title: 'Atlas found on your site', text: 'Confirming it now.' },
    ],
  },
  verifying: {
    live: false,
    settled: false,
    healthy: false,
    banners: () => [
      { type: 'default', title: 'Checking your site…', text: 'This takes a few seconds.' },
    ],
  },
  failed: {
    live: false,
    settled: false,
    healthy: false,
    banners: () => [
      {
        type: 'error',
        title: 'Could not confirm the install',
        text: 'Someone opened the map on your page, but we could not open it ourselves. Is the page public?',
      },
    ],
  },
  live: {
    live: true,
    settled: true,
    healthy: true,
    banners: () => [
      {
        type: 'success',
        title: 'Your atlas is live',
        text: 'Visitors can use it, and search engines can read your class pages.',
        linkLive: true,
      },
    ],
  },
  'live-unlisted': {
    live: true,
    settled: true,
    healthy: true,
    banners: () => [
      {
        type: 'success',
        title: 'Your atlas is live',
        linkLive: true,
      },
    ],
  },
  'live-unconnected': {
    live: true,
    settled: false,
    healthy: true,
    banners: () => [
      {
        type: 'default',
        title: 'The map works in your app',
        text: 'Share and downloads are not connected yet, so those buttons may do nothing.',
      },
    ],
  },
  'live-search-problems': {
    live: true,
    settled: false,
    healthy: false,
    banners: () => [
      {
        type: 'warning',
        title: 'Live, with search problems',
        text: 'Visitors are not affected, but search engines cannot read part of it. Fix what is marked in red.',
      },
    ],
  },
  // Alone, the size is one piece of news, so the headline is the notice: a summary above it would
  // say the same thing twice on one screen.
  'live-no-room': {
    live: true,
    settled: true,
    healthy: false,
    banners: ({ sizeWarning }) => [
      { type: 'warning', title: NO_ROOM_TITLE, text: sizeWarning, anchor: SIZING_LINK },
    ],
  },
  'live-no-room-and-search': {
    live: true,
    settled: false,
    healthy: false,
    banners: ({ sizeWarning }) => [
      {
        type: 'warning',
        title: 'Live, with problems to fix',
        text: 'The map is too small to use, and search engines cannot read part of it.',
      },
      {
        type: 'warning',
        title: 'The map needs more room',
        text: sizeWarning,
        anchor: SIZING_LINK,
      },
    ],
  },
}

/** Every banner at the top of the tab, in the order it shows them. */
export function installBanners(model: InstallModel): BannerContent[] {
  return SITUATIONS[model.situation].banners(model)
}

/**
 * The claim answers worth a banner of their own. `worldwide` and
 * `no-class-addresses` are not here: neither is something to fix.
 */
const CLAIM_TITLES: Partial<Record<ClaimResult['status'], string>> = {
  taken: 'Another website already has this region’s links',
  'unknown-mount': 'We have not seen this page yet',
}

/**
 * What one press of a Check button found, as a banner.
 *
 * The verification answer leads when there is one, because it is about the page
 * the volunteer just worked on. A claim that went wrong leads otherwise: without
 * a claim there is often nothing to verify, and its message says why.
 */
export function checkOutcome(args: {
  /** `null` when the widget has not reported itself from this address. */
  path: string | null
  reported: boolean
  claim: ClaimResult | null
  verify: Pick<VerifyEmbedResponse, 'status' | 'message' | 'seo' | 'tooSmall'> | null
  /** `false` for a track whose search checks say nothing (`hasSearchListings`). */
  searchListings?: boolean
}): BannerContent {
  const { path, reported, claim, verify, searchListings = true } = args
  if (!reported) {
    return {
      type: 'warning',
      title: 'Not found yet',
      text: `Publish the page at ${path ?? 'this address'}, open it once in your browser, then check again.`,
    }
  }

  const claimTitle = claim ? CLAIM_TITLES[claim.status] : undefined

  if (verify?.status === 'verified') {
    const problems = searchListings
      ? verify.seo.filter((result) => result.status === 'fail').length
      : 0
    if (claimTitle && claim) return { type: 'warning', title: claimTitle, text: claim.message }
    // The size leads any search problem: a box nobody can browse in is the news for visitors,
    // and a green "Everything checks out" beside the tab's own size warning reads as a bug.
    if (verify.tooSmall) {
      const also =
        problems > 0
          ? ` There ${problems === 1 ? 'is' : 'are'} also ${problems} search problem${problems === 1 ? '' : 's'}.`
          : ''
      return {
        type: 'warning',
        title: NO_ROOM_TITLE,
        text: `${sizeWarningFor(verify.tooSmall)}${also}`,
        anchor: SIZING_LINK,
      }
    }
    return problems > 0
      ? {
          type: 'warning',
          title: `Live, with ${problems} search problem${problems === 1 ? '' : 's'}`,
          text: 'Visitors are not affected. Fix what is marked in red, then check again.',
        }
      : {
          type: 'success',
          title: 'Everything checks out',
          text: searchListings
            ? 'The atlas is live, and search engines can read it.'
            : 'The atlas is live on your site.',
        }
  }
  if (verify?.status === 'failed') {
    return { type: 'error', title: 'Could not confirm the install', text: verify.message }
  }
  if (claimTitle && claim) return { type: 'warning', title: claimTitle, text: claim.message }
  if (verify?.status === 'inconclusive') {
    return { type: 'default', title: 'Could not check right now', text: verify.message }
  }
  return {
    type: 'error',
    title: 'Could not run the check',
    text: 'Nothing was changed. Try again in a moment.',
  }
}

/**
 * Whether nothing the tab reads can change without a person, so its poll may stop.
 *
 * A confirmed install, or one whose only problem is the element's size — which no report and no
 * check can move, since it is the host page's own layout. Polling on would be hundreds of
 * document reads an hour saying the same thing, which is what the poll's settle test exists to
 * avoid. "Check again" is the way back from either.
 */
export function installSettled(model: InstallModel): boolean {
  return SITUATIONS[model.situation].settled
}

/**
 * Whether anything about this install is worth raising where the volunteer did not come to look.
 *
 * Everything but a live install with nothing broken — so a surface outside the Install tab
 * shows the same banners the tab does, and shows none once there is nothing to say. `verifying`
 * cannot reach such a surface: the busy flag is one visit's.
 */
export function installNeedsAttention(model: InstallModel): boolean {
  return !SITUATIONS[model.situation].healthy
}
