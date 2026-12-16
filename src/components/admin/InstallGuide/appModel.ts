import type { BannerContent, Milestone } from './installModel'

import { appQuietSince } from '@/lib/clients/appReport'
import { formatShortDate } from '@/lib/datetime'
import type { ClientAppReport } from '@/payload-types'

import { milestone } from './installModel'

/** What an app's record says about its map, for every surface that shows it. */
interface AppInstall {
  banners: BannerContent[]
  milestones: Milestone[]
  /** Worth raising where nobody came to look: the edit form. */
  attention: boolean
}

/**
 * An app's status, from what the map reported when it was last opened (`Clients.appReport`).
 *
 * ⚠ **Quiet is a question, never a failure**: an app nobody opened for a while and an app whose map
 * broke look the same from here.
 */
export function appInstall(
  report: ClientAppReport | null | undefined,
  now = new Date(),
): AppInstall {
  const quiet = appQuietSince(report, now)
  const lastOpened = report ? formatShortDate(report.lastSeen) : ''
  const connected = Boolean(report?.channelSeen)

  const milestones = [
    !report
      ? milestone('opened', 'Atlas opened with your key', 'todo')
      : milestone(
          'opened',
          'Atlas opened with your key',
          quiet ? 'quiet' : 'done',
          `Last opened ${lastOpened}`,
        ),
    connected
      ? milestone('channel', 'Share and downloads connected', 'done')
      : milestone('channel', 'Share and downloads connected', 'todo'),
  ]
  return { attention: !report || quiet !== null, banners: [banner()], milestones }

  function banner(): BannerContent {
    if (!report) {
      return {
        type: 'default',
        title: 'Not opened yet',
        text: 'Follow the install steps. We notice by ourselves when someone opens the atlas in your app.',
      }
    }
    if (quiet) {
      return {
        type: 'warning',
        title: `No one has opened the map in your app since ${lastOpened}`,
        text: 'Is it still working? Open it once in your app. If the map shows, this message goes away.',
      }
    }
    if (!connected) {
      return {
        type: 'default',
        title: 'The map works in your app',
        text: 'Share and downloads are not connected yet, so some buttons in the map may do nothing.',
      }
    }
    return {
      type: 'success',
      title: 'Your atlas is live',
      text: 'People can find classes in your app.',
    }
  }
}
