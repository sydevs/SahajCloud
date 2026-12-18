import type { Snippet } from '@/components/admin/CopyBlock'
import {
  type Platform,
  SITE_TRACKS,
  type SiteTrack,
  type TrackFacts,
  TRACKS,
} from '@/lib/clients/site'
import type { SeoCheckId } from '@/lib/clients/verification'

/**
 * What the Install tab knows of each platform and track before any step is built: the types a step is
 * written in, and the tables that name them. The steps themselves are `steps.ts`.
 */

/**
 * Which family of site this is: the volunteer's first and only real choice. `app` is a mobile app's
 * only one, which nobody picks, because the record's type settles it.
 */
export type PlatformId = Platform

/**
 * The sub-choice inside a platform, or the platform itself where there is none:
 * `site.track`'s vocabulary, which the record stores so the tab reopens on it.
 */
export type TrackId = SiteTrack

/**
 * Every step any track can have.
 *
 * One union rather than free strings, so a check can only be routed to a step
 * that exists. `tests/unit/install-steps.spec.ts` is what makes that a failure
 * rather than a silent mis-route.
 */
export type StepId =
  | 'install-plugin'
  | 'set-up'
  | 'shortcode'
  | 'block'
  | 'add-page'
  | 'add-element'
  | 'add-router'
  | 'paste-routers'
  | 'add-text'
  | 'snippet'
  | 'catch-all'
  | 'render-seo'
  | 'app-screen'
  | 'try-it'

/**
 * What a volunteer does about an element too small for the inline atlas (#1264).
 *
 * At the foot of the tab, and only while a verified embed reported such a box. Every line is
 * something to change on their own page, in the words their own editor uses: the widget guide
 * this replaced is written for whoever writes the CSS, and the one volunteer per site is not
 * them. The numbers stay in the banner, which has measured them.
 */
export const SIZING_HELP: { anchor: string; intro: string; steps: string[]; title: string } = {
  /** The id of the section on the Install tab, so a banner about the box can lead to it. */
  anchor: 'install-sizing-help',
  title: 'Give the atlas more room',
  intro:
    'The space for the map is too small, so visitors see only a heading and an **Expand map** button. One of these usually fixes it.',
  steps: [
    'If the map is in a sidebar or a narrow column, move it to the main part of the page.',
    'If your design keeps the whole page narrow, give this page a full-width layout.',
    'If you set a height for the map, choose a taller one.',
    'Open the page in your browser, then press **Check again**.',
  ],
}

/** One instruction, with the value or file it needs right beside it. */
export type Action =
  | string
  | {
      text: string
      snippet?: Snippet
      download?: { label: string; url: string }
      /** Alternatives, shown as bullets under the sentence — one per editor, say. */
      items?: string[]
      /** A choice the volunteer makes here, which changes the snippet below it. */
      choice?: 'embed-height'
      table?: ReferenceTable
    }

/** Rows a developer looks one thing up in. The first cell names the row. */
export interface ReferenceTable {
  headings: string[]
  rows: string[][]
}

export interface Step {
  id: StepId
  title: string
  /** In the order they are done. */
  actions: Action[]
  /**
   * Nothing we can fetch tells us whether this step was done.
   *
   * ⚠ **Marked rather than hidden.** Renaming a page or moving the map are real
   * steps; they just cannot carry a check, and a step showing a permanent grey
   * light reads as broken.
   */
  unobservable?: boolean
  /** A notice at the top of the step, for a site the step cannot work on. */
  notice?: Notice
}

/** A banner's two lines: what it is about, then what to do. */
export interface Notice {
  title: string
  text: string
  tone?: 'warning'
  /** A button that switches the tab to a track that works where this one cannot. */
  action?: { label: string; to: TrackId }
}

/** Step 4 of the tab: what comes once the atlas works. */
export interface FollowOn {
  title: string
  intro: string
  /** Nothing in it is checked, so its steps carry no status at all. */
  optional?: boolean
  steps: Step[]
}

/**
 * Which step each failing signal tells the volunteer to redo.
 *
 * A failing check that names no step is a red light with no action behind it,
 * which is worse than no light — so every track declares all four.
 */
export interface CheckRouting {
  /** The widget has never reported itself on the chosen page. */
  noReport: StepId
  /** A report arrived, but the `<head>` is not ours: `title`, `canonical`, `json-ld`. */
  head: StepId
  /** The crawlable text is missing. */
  body: StepId
  /** No sitemap on the site lists the page. */
  sitemap: StepId
  /**
   * The step that gives each class an address of its own, for a track whose
   * own steps set that up. Confirmed when the widget reports `routing=path`
   * and the routing probe finds the server answering under the page.
   */
  routing?: StepId
}

/** A track whose one step answers for every signal. */
export function allAt(step: StepId): CheckRouting {
  return { noReport: step, head: step, body: step, sitemap: step }
}

/** How the tab names a track. */
interface TrackWording {
  label: string
  /** Shown under the sub-choice: how a volunteer recognises their own site. A developer needs none. */
  recognise?: string
  /**
   * Why the tab asks for the site's language, on a track where nothing else
   * can tell. Absent where the page declares its own (`<html lang>`), which
   * the widget and the search checks both read.
   */
  languageHelp?: string
}

/** What the tab knows of a track before building its steps: its facts (`TRACKS`) and its wording. */
export type TrackMeta = TrackFacts & TrackWording

export interface Track extends TrackMeta {
  id: TrackId
  /**
   * A plan the track relies on, stated above the steps as information. A
   * condition rather than a step: nothing done in this tab changes a site's
   * plan, so there is nothing to tick off — and most sites already have it, so
   * it is not worded as a warning.
   */
  requires?: Notice
  /** Step 3: the atlas working on the site. */
  steps: Step[]
  /** Step 4, where the track has one. */
  more?: FollowOn
  checks: CheckRouting
  /**
   * What the volunteer should know before choosing this track, shown as a warning.
   *
   * ⚠ **Shown, not hidden in a comment.** The Studio menu names come from Wix's
   * own documentation and nobody has walked them — a volunteer who hits a missing
   * menu needs to know that was expected.
   */
  caveat?: Notice
}

/** In the order they are offered. */
const SITE_PLATFORM_LABELS = {
  custom: 'Custom site',
  wordpress: 'WordPress',
  wix: 'Wix',
  squarespace: 'Squarespace',
  iframe: 'Iframe only',
} as const

/** What a website chooses between: every platform but a mobile app's, which nobody picks. */
export type SitePlatformId = keyof typeof SITE_PLATFORM_LABELS

export const PLATFORM_LABELS: Record<PlatformId, string> = {
  ...SITE_PLATFORM_LABELS,
  app: 'Mobile app',
}

export const SITE_PLATFORMS = Object.keys(SITE_PLATFORM_LABELS) as SitePlatformId[]

export const PLATFORM_RECOGNISE: Partial<Record<PlatformId, string>> = {
  wordpress: 'Your admin address ends in /wp-admin.',
  wix: 'You edit your site in the Wix Editor or Wix Studio.',
  custom: 'A developer can add code to your site.',
  squarespace: 'You edit your site at squarespace.com.',
  iframe: 'You can paste an embed box on a page, but not add code to it.',
}

const TRACK_WORDING: Record<TrackId, TrackWording> = {
  'wp-selfhosted': {
    label: 'Self-hosted',
    recognise: 'Your WordPress admin has a Plugins → Add New Plugin page.',
  },
  'wp-com': {
    label: 'WordPress.com',
    recognise: 'Your site is hosted by WordPress.com.',
  },
  wix: {
    label: 'Wix',
    recognise: PLATFORM_RECOGNISE.wix,
    // The router answers before Wix renders the page, and Multilingual leaves
    // the main language out of the address it hands over.
    languageHelp: 'Search engines read your class pages in this language.',
  },
  squarespace: {
    label: 'Squarespace',
    recognise: PLATFORM_RECOGNISE.squarespace,
  },
  custom: { label: 'Custom site', recognise: PLATFORM_RECOGNISE.custom },
  iframe: {
    label: 'Iframe only',
    recognise: PLATFORM_RECOGNISE.iframe,
    // A frame cannot read the page around it, so the snippet names the language.
    languageHelp: 'The map’s language. If empty, it follows each visitor’s browser.',
  },
  'react-native': { label: 'React Native' },
  swift: { label: 'Swift (iOS)' },
  kotlin: { label: 'Kotlin (Android)' },
  'other-app': { label: 'Something else' },
}

/** Every track, in the order it is offered under its platform. */
export const TRACK_META = Object.fromEntries(
  SITE_TRACKS.map((id) => [id, { ...TRACKS[id], ...TRACK_WORDING[id] }]),
) as Record<TrackId, TrackMeta>

/** What the tab calls what it installs into, for a website and for an app. */
export const SURFACE_WORDING: Record<
  'website' | 'app',
  {
    platformQuestion: string
    versionQuestion: string
    installHeading: string
    installIntro: (regionName: string | null) => string | null
  }
> = {
  website: {
    platformQuestion: 'What kind of site is it?',
    versionQuestion: 'Which version is it?',
    installHeading: 'Get the atlas on your site',
    installIntro: () => null,
  },
  app: {
    platformQuestion: 'What is your app written in?',
    versionQuestion: 'What is your app written in?',
    installHeading: 'Add the atlas to your app',
    installIntro: (regionName) =>
      `For your app’s developer. This adds a full-screen map that opens on ${regionName ?? 'the whole world'}.`,
  },
}

/** Which tracks sit under each platform, in the order they are offered. */
export const TRACKS_BY_PLATFORM = Object.fromEntries(
  (Object.keys(PLATFORM_LABELS) as PlatformId[]).map((platform) => [
    platform,
    (Object.keys(TRACK_META) as TrackId[]).filter((id) => TRACK_META[id].platform === platform),
  ]),
) as Record<PlatformId, TrackId[]>

/** The checks a step answers: `language` belongs to the site's language setting. */
export type StepCheckId = Exclude<SeoCheckId, 'language'>

/** Which of the three signals a failing SEO check belongs to. */
export function signalFor(check: StepCheckId): 'head' | 'body' | 'sitemap' {
  if (check === 'sitemap') return 'sitemap'
  if (check === 'body') return 'body'
  return 'head'
}

/** The step a failing check tells the volunteer to redo. */
export function stepForCheck(track: Track, check: StepCheckId): StepId {
  return track.checks[signalFor(check)]
}
