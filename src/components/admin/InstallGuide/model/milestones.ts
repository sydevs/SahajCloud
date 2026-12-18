import type { InstallConcern, InstallModel, InstallSituation } from './installModel'
import type { Track } from '../steps/trackMeta'

import type { ReportedMount } from '@/lib/clients/site'
import { hasSearchListings, isQuiet, MIN_EMBED_BOX } from '@/lib/clients/site'
import { formatShortDate } from '@/lib/datetime'
import type { Client } from '@/payload-types'

import { SITUATIONS } from './banners'

/**
 * How one row of the progress table stands.
 *
 * `elsewhere` is another website's: shown, so the volunteer learns why their page is not the
 * region's home, and left out of the count, because it is nothing for them to finish. `quiet` is a
 * question rather than a fault: nothing says an app nobody opened is broken.
 */
export type MilestoneState = 'done' | 'failed' | 'todo' | 'elsewhere' | 'quiet'

export interface Milestone {
  /** The rows are in {@link INSTALL_CONCERNS} order. */
  id: InstallConcern
  label: string
  state: MilestoneState
  /** One of {@link MILESTONE_STATUS}, or "Checking…" while a check runs. */
  status: string
  /** A second line under the label, where there is something specific to say. */
  note?: string
}

/** The Status column's whole vocabulary, so every row reads the same way. */
export const MILESTONE_STATUS: Record<MilestoneState, string> = {
  done: 'Done',
  todo: 'Not yet',
  failed: 'Needs fixing',
  elsewhere: 'Claimed by another website',
  quiet: 'Still working?',
}

/** One row of the progress table, its status the state's own word. */
function milestone(
  id: Milestone['id'],
  label: string,
  state: MilestoneState,
  note?: string,
): Milestone {
  return { id, label, state, status: MILESTONE_STATUS[state], ...(note ? { note } : {}) }
}

/** The region this website could hold the atlas links of, and who holds them now. */
export interface RegionStanding {
  /** The region's name, or `null` for a worldwide map. */
  name: string | null
  /** Whether the Atlas config names this website for every region without one of its own. */
  fallback: boolean
  /** The public name of another website holding them, or `null`. */
  heldBy: string | null
}

/**
 * The progress table: what is done, in the order it happens.
 *
 * Every label is a thing and its state, every status one of a few words, so the rows read down the
 * column; what is specific to one row goes in its note.
 *
 * ⚠ **A row that can never be finished is left out** (`TrackMeta.classAddresses`,
 * `hasSearchListings`). What such a track gives up is its own caveat, shown where the track
 * is chosen.
 *
 * **Class addresses are done in either shape**: a `?atlas=` link is an address a visitor can
 * share, and serving `/classes/ca/ontario` as well is what search listings need.
 */
export function buildMilestones(args: {
  type: Client['type']
  model: InstallModel
  /** Whether this website is the home for its region's links (`canonical.owned`). */
  owned: boolean
  /** `null` until one is chosen. */
  track: Pick<Track, 'id' | 'classAddresses'> | null
  region: RegionStanding
  /** The host the volunteer typed, for the notes, until a canonical embed names one. */
  host?: string | null
}): Milestone[] {
  const { model, owned, region, track } = args
  if (model.appMilestones) return model.appMilestones
  // Off the model, so the banners and the progress table cannot read two different records of
  // the same page.
  const verification = model.setupPage
  const searchListings = hasSearchListings(track?.id)
  const classAddresses = track?.classAddresses !== false
  const [first, ...rest] = model.reported
  const site = verification?.verified?.domain ?? args.host ?? first?.host ?? 'your site'
  const problems = model.failures.length + model.mapPagesVerdict.problems.length
  // Off the situation, never `verification.verified` again: that one reads a
  // released website as confirmed.
  const live = SITUATIONS[model.situation].live

  const confirmed: Milestone = live
    ? milestone('confirmed', 'Install confirmed', 'done')
    : model.situation === 'failed'
      ? milestone('confirmed', 'Install confirmed', 'failed', 'We could not open your page')
      : {
          ...milestone('confirmed', 'Install confirmed', 'todo'),
          ...(model.situation === 'verifying' ? { status: 'Checking…' } : {}),
        }

  // Only a confirmed install has an answer about its size. Read off `problems`, so the row and the
  // banner agree; the banner is what quotes the measured box.
  const room: Milestone = model.problems.includes('room')
    ? milestone('room', 'Map size', 'failed', `Needs at least ${MIN_EMBED_BOX} pixels`)
    : live
      ? milestone('room', 'Map size', 'done')
      : milestone('room', 'Map size', 'todo')

  const probe = verification?.routingProbe?.verdict
  return [
    first
      ? milestone(
          'seen',
          'Atlas detected',
          'done',
          `${first.host}${first.mount}${rest.length > 0 ? ` and ${rest.length} more` : ''}`,
        )
      : milestone('seen', 'Atlas detected', 'todo'),
    confirmed,
    room,
    ...regionMilestone({ classAddresses, owned, region, site }),
    ...(!classAddresses
      ? []
      : [
          probe
            ? milestone(
                'routing',
                'Class addresses',
                'done',
                `Each class has its own link on ${site}`,
              )
            : milestone('routing', 'Class addresses', 'todo'),
        ]),
    ...(!searchListings
      ? []
      : [
          !verification?.seo
            ? milestone('search', 'Search listings', 'todo')
            : problems > 0
              ? milestone(
                  'search',
                  'Search listings',
                  'failed',
                  `${problems} problem${problems === 1 ? '' : 's'}, marked in red`,
                )
              : milestone(
                  'search',
                  'Search listings',
                  'done',
                  'Search engines can read your class pages',
                ),
        ]),
  ]
}

/** The Region claimed row, or none for a website that can never hold a region's links. */
function regionMilestone(args: {
  classAddresses: boolean
  owned: boolean
  region: RegionStanding
  site: string
}): Milestone[] {
  const { classAddresses, owned, region, site } = args
  const place = region.name ?? 'regions without a website of their own'
  const row = (state: MilestoneState, note: string) => [
    milestone('region', 'Region claimed', state, note),
  ]
  if (owned) return row('done', `Atlas links for ${place} lead to ${site}`)
  if (!classAddresses || (region.name === null && !region.fallback)) return []
  if (!region.heldBy) return row('todo', `Atlas links for ${place} will lead to ${site}`)
  const note = `Atlas links for ${place} lead there. Ask an admin if that’s wrong.`
  return [
    {
      ...milestone('region', 'Region claimed', 'elsewhere', note),
      status: `Claimed by ${region.heldBy}`,
    },
  ]
}

/**
 * An app's whole install: what its map has come to and the progress table that says so. Opening
 * the map is the whole proof, since there is no page here that a check could load.
 *
 * ⚠ **Quiet is a question, never a failure**: an app nobody opened for a while and an app whose map
 * broke look the same from here.
 */
export function appInstall(
  candidate: ReportedMount | null,
  busy: boolean,
): { situation: InstallSituation; milestones: Milestone[] } {
  const quiet = candidate !== null && isQuiet(candidate.record.lastSeen, new Date())
  const situation: InstallSituation = busy
    ? 'verifying'
    : candidate === null
      ? 'waiting'
      : quiet
        ? 'quiet'
        : candidate.record.channel
          ? 'live-unlisted'
          : 'live-unconnected'
  const opened = candidate ? (situation === 'quiet' ? 'quiet' : 'done') : 'todo'
  const lastSeen = candidate ? formatShortDate(candidate.record.lastSeen) : ''
  return {
    situation,
    milestones: [
      milestone(
        'seen',
        'Atlas opened with your key',
        opened,
        lastSeen ? `Last opened ${lastSeen}` : undefined,
      ),
      milestone(
        'channel',
        'Share and downloads connected',
        candidate?.record.channel ? 'done' : 'todo',
      ),
    ],
  }
}

/** How many of the milestones are done. A row another website holds is in neither count. */
export function installProgress(milestones: Milestone[]): { done: number; total: number } {
  const counted = milestones.filter((milestone) => milestone.state !== 'elsewhere')
  return {
    done: counted.filter((milestone) => milestone.state === 'done').length,
    total: counted.length,
  }
}
