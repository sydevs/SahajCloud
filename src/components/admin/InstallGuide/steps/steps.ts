import type { InstallValues } from './templates'

import type { Snippet } from '@/components/admin/CopyBlock'
import {
  type AppTrackId,
  type Platform,
  SITE_TRACKS,
  type SiteTrack,
  type TrackFacts,
  TRACKS,
} from '@/lib/clients/site'
import type { SeoCheckId } from '@/lib/clients/verification'
import { LOCALE_CODES } from '@/lib/locales'

import { appSteps } from './appSteps'
import {
  CONTENT_ELEMENT_ID,
  customServerTemplate,
  widgetSnippet,
  wixCustomElementSettings,
  wixPageCodeTemplate,
  wixRouterPageName,
  wixRoutersTemplate,
} from './templates'

/**
 * What a volunteer is asked to do, per platform, as data (#1055).
 *
 * One non-technical volunteer per site, so: one action per line, the exact menu name, every
 * value prefilled, an id a failing check can name, and no step asking for a check by hand. A
 * working map first, listings second (`Track.more`); `tests/unit/install-steps.spec.ts` pins that.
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
 * The plugin's release zip, at an address that never changes.
 *
 * ⚠ **Resolves only while every release attaches an unversioned
 * `sahaj-atlas.zip`** beside its versioned one — `releases/latest/download/`
 * names an asset, not a pattern. That asset is sydevs/SahajAtlasWordpress's
 * `release.yml` to attach (sydevs/SahajAtlasWordpress#76); drop it there and
 * this link 404s for every volunteer.
 */
export const WORDPRESS_PLUGIN_ZIP_URL =
  'https://github.com/sydevs/SahajAtlasWordpress/releases/latest/download/sahaj-atlas.zip'

/** Where the plugin puts the page it creates, before anyone renames it. */
export const WORDPRESS_DEFAULT_PATH = '/find-a-class'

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
interface CheckRouting {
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
function allAt(step: StepId): CheckRouting {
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

/** Step 4's title wherever it is search listings. */
const SEO_TITLE = 'Let search engines list your classes'

/**
 * The router and the map on it, from the start, in the Wix Editor and Wix Studio alike.
 *
 * ⚠ **The router comes first because a page cannot become one.** Wix gives a router a page of
 * its own, so a map first placed on an ordinary page has to be carried across before any class
 * has an address. Coding and routers are free on every Wix plan; the Custom Element needs Premium.
 */
function wixSteps(values: InstallValues): Step[] {
  const element = wixCustomElementSettings(values)
  const page = wixRouterPageName(values.prefix)
  // ⚠ **One track for both editors, walked on a real account (2026-11-05).** Once coding is on
  // they share every panel this install touches, and differ in three places — turning coding on,
  // the Custom Element's menu, and how an element is stretched — each said in the one line it
  // applies to.
  return [
    {
      id: 'add-router',
      title: 'Turn on coding and add a router',
      unobservable: true,
      notice: WIX_NO_CODING,
      actions: [
        {
          text: 'Turn on coding:',
          items: [
            'In the Wix Editor, click Dev Mode in the top bar, then Turn on Dev Mode.',
            'In Wix Studio, click **{ }** in the left bar, then Start Coding Manually.',
          ],
        },
        'In the Page Code panel, click + next to Main Pages, choose Add router, and click Continue.',
        {
          text: 'Enter this as the URL prefix, and click Add & Edit Code:',
          snippet: { label: 'URL prefix', value: values.prefix, kind: 'text' },
        },
        `If Wix says a page already uses that prefix, change that page’s address (its ⋯ menu → SEO Basics → URL slug), then try again.`,
        `Wix creates a page called ${page}. Do not rename it.`,
      ],
    },
    {
      id: 'paste-routers',
      title: 'Paste the router code',
      actions: [
        {
          text: 'In the code panel at the bottom, open the routers.js tab and replace everything in it with this:',
          snippet: {
            label: 'backend/routers.js',
            value: wixRoutersTemplate(values),
            kind: 'javascript',
          },
        },
      ],
    },
    {
      id: 'add-element',
      title: 'Add the map and publish',
      actions: [
        {
          text: `On the ${page} page, add a Custom element:`,
          items: [
            'In the Wix Editor, click Add Elements (+), then Embed Code → Custom element.',
            'In Wix Studio, click Add Elements (+), then Embed & Social → Custom Element.',
          ],
        },
        {
          text: 'Click Choose Source, and replace the Server URL with:',
          snippet: { label: 'Server URL', value: element.serverUrl, kind: 'text' },
        },
        {
          text: 'Replace the Tag name with:',
          snippet: { label: 'Tag name', value: element.tagName, kind: 'text' },
        },
        {
          text: 'Make the map as wide as the page and about as tall as the screen:',
          items: [
            'In the Wix Editor, click the ↔ button above it, then drag its bottom edge down.',
            'In Wix Studio, set its width (W) and height (H) in the panel on the right.',
          ],
        },
        'Click Publish. The map shows on your published site, not in the editor.',
      ],
    },
  ]
}

/**
 * The one thing the router does not already give search engines: each page's
 * text, in an element the page code fills.
 */
function wixMore(values: InstallValues): FollowOn {
  const page = wixRouterPageName(values.prefix)
  return {
    title: 'Let search engines read your classes',
    intro: 'Search engines can already find each class by its title. This adds its description.',
    steps: [
      {
        id: 'add-text',
        title: 'Add the class descriptions',
        actions: [
          `On the ${page} page, click Add Elements (+) → Text, and add a paragraph below the map. The code will replace its words.`,
          {
            text: 'With the paragraph selected, set the ID box at the right of the code panel to:',
            snippet: { label: 'Element ID', value: CONTENT_ELEMENT_ID, kind: 'text' },
          },
          {
            text: `In the code panel, open the ${page} tab and replace everything in it with this:`,
            snippet: { label: 'Page code', value: wixPageCodeTemplate(), kind: 'javascript' },
          },
          'Click Publish.',
        ],
      },
    ],
  }
}

/**
 * Shown in the Wix step that asks for Dev Mode, where a site without it finds out.
 *
 * ⚠ **Wix's two newest editors cannot run this install, and new Wix sites start in one.**
 * Harmony has no custom code and Studio Two has neither routers nor custom elements; a Harmony
 * site cannot be moved out. Told apart by what is missing: no Dev Mode, no `{ }` (2026-11-05).
 */
const WIX_NO_CODING: Notice = {
  title: 'No Dev Mode or { } in your editor?',
  text: 'Your site uses Wix Harmony or Studio Two, which cannot run the map’s code yet.',
  action: { label: 'Switch to Iframe only', to: 'iframe' },
}

/** The Wix track's checks. The sitemap is the router code's own `_SiteMap`, so a missing entry points there. */
const WIX_CHECKS: CheckRouting = {
  noReport: 'add-element',
  head: 'paste-routers',
  body: 'add-text',
  sitemap: 'paste-routers',
}

/**
 * Both WordPress tracks' checks.
 *
 * All one step on purpose: the plugin owns the whole `<head>`, the body and the
 * sitemap, and every one of them follows from the key and the page it creates.
 */
const WORDPRESS_CHECKS = allAt('set-up')

/**
 * The WordPress steps. The two tracks differ by one menu path, so they share a helper.
 *
 * The page the plugin creates is always at {@link WORDPRESS_DEFAULT_PATH}, so a site wanting the
 * atlas elsewhere is told how to move it — at the step that shows the address, since the page
 * does not exist until then.
 */
function wordpressSteps(values: InstallValues, options: { dotCom: boolean }): Step[] {
  const uploadPath = options.dotCom
    ? 'Plugins → Upload Plugin'
    : 'Plugins → Add New Plugin → Upload Plugin'
  const slug = values.atlasUrl.split('?')[0].split('/').filter(Boolean).pop()
  const rename =
    slug && values.atlasUrl !== WORDPRESS_DEFAULT_PATH
      ? [
          {
            text: `The page’s address is ${WORDPRESS_DEFAULT_PATH}. To change it to ${values.atlasUrl}, open Pages, hover over “Find a meditation class”, click Quick Edit, set the Slug to this, and click Update:`,
            snippet: { label: 'Slug', value: slug, kind: 'text' as const },
          },
        ]
      : []

  return [
    {
      id: 'install-plugin',
      title: 'Install the plugin',
      actions: [
        {
          text: 'Download the plugin:',
          download: { label: 'Download sahaj-atlas.zip', url: WORDPRESS_PLUGIN_ZIP_URL },
        },
        `In WordPress, open ${uploadPath}, choose the file, and click Install Now.`,
        'Click Activate. The plugin updates itself.',
      ],
    },
    {
      id: 'set-up',
      title: 'Add your key and create the page',
      actions: [
        'Open Settings → Sahaj Atlas.',
        {
          text: 'Paste this key into the API key box, and click Save Changes:',
          snippet: { label: 'API key', value: values.apiKey, kind: 'text' },
        },
        'Click Create the Atlas page.',
        ...rename,
        'Add the page to your site’s menu (Appearance → Menus).',
      ],
    },
  ]
}

/** The shortcode and the block, for an atlas inside some other page. */
const WORDPRESS_MORE: FollowOn = {
  title: 'Show the atlas inside other pages',
  intro:
    'Optional. Use one of these to show the atlas on another page too, such as your home page. Each page can show one atlas.',
  optional: true,
  steps: [
    {
      id: 'shortcode',
      title: 'With the shortcode',
      actions: [
        {
          text: 'Add this to any page or post, or to a page builder’s Shortcode widget:',
          snippet: { label: 'The map', value: '[sahaj_atlas]', kind: 'text' },
        },
        {
          text: 'To open it at a country or city, find the place on sahajatlas.com and paste its address between the quotes:',
          snippet: {
            label: 'Opened at a country',
            value: '[sahaj_atlas atlas="https://sahajatlas.com/gb"]',
            kind: 'text',
          },
        },
        {
          text: 'To show a list of classes instead of the map, add map="false":',
          snippet: {
            label: 'One city’s classes, as a list',
            value: '[sahaj_atlas map="false" atlas="https://sahajatlas.com/gb/london"]',
            kind: 'text',
          },
        },
      ],
    },
    {
      id: 'block',
      title: 'With the block',
      actions: [
        'In the block editor, add the Sahaj Atlas block.',
        {
          text: 'Choose its settings on the right:',
          items: [
            'Open at: paste an address from sahajatlas.com to open at a country or city.',
            'Show the map: turn this off to show a list of classes instead.',
            'Shape: the map’s proportions, such as 16:9. Leave it empty for a square.',
          ],
        },
        'In Beaver Builder, add the Sahaj Atlas module instead. It has the same settings.',
      ],
    },
  ],
}

/**
 * The atlas on one Squarespace page, in a Code Block.
 *
 * ⚠ **Class addresses, as `?atlas=` links, and no search listings.** Squarespace serves no page
 * for an address it has none for, so the snippet carries no `routing=path`, and its canonical tag
 * folds every class address into the one page. Help pages, 2026-11-05; untested on a real site.
 */
function squarespaceSteps(values: InstallValues, snippet: string): Step[] {
  const slug = values.prefix
  // ⚠ **Logged in, Squarespace shows no map.** It swaps every script in a Code Block for a
  // "disabled while you're logged in" notice, and its "Preview in safe mode" renders the code in
  // a sandboxed frame the widget may not run in — so the step sends the volunteer to a private
  // window.
  return [
    {
      id: 'add-page',
      title: 'Add the atlas page',
      unobservable: true,
      actions: [
        'In the Pages panel, click + next to Main Navigation, then + Add Blank → Page. Give it a clear name, such as “Free classes”.',
        {
          text: 'Hover over the new page, click its gear icon, set the URL slug to this, and click Save:',
          snippet: { label: 'URL slug', value: slug, kind: 'text' },
        },
      ],
    },
    {
      id: 'snippet',
      title: 'Add the map and save',
      notice: {
        title: 'On an older 7.0 template?',
        text: 'If the bottom of your Pages panel does not show “Version 7.1”, open Site styles and turn off Enable Ajax loading. Otherwise visitors must refresh the page to see the map.',
      },
      actions: [
        'Click Edit at the top left. Hover over the page, click Add Block, and search for Code.',
        'Click the Code block’s pencil icon. Set Mode to HTML, and leave Display Source off.',
        {
          text: 'Choose the map’s height, then paste this into the block:',
          choice: 'embed-height',
          snippet: { label: 'Embed snippet', value: snippet, kind: 'html' },
        },
        'Drag the block’s edges out to the full width of the section.',
        'Click Exit, then Save.',
        'While you are logged in, Squarespace shows “Embedded scripts are disabled” instead of the map. Open the page in a private window to see it.',
        'In Settings → Site availability, choose Public. We cannot see a private site.',
      ],
    },
  ]
}

/** Every track, prefilled from one record's own key and, for a website, its chosen address. */
export function tracksFor(values: InstallValues): Record<TrackId, Track> {
  const snippetWithRouting = widgetSnippet(values, { routing: true })
  const snippetPlain = widgetSnippet(values, { routing: false })
  const snippetFramed = widgetSnippet(values, { routing: false, locale: true })
  const cms = values.cmsUrl.replace(/\/+$/, '')
  const auth = `Authorization: clients API-Key ${values.apiKey}`
  const track = (id: TrackId, rest: Omit<Track, 'id' | keyof TrackMeta>): Track => ({
    id,
    ...TRACK_META[id],
    ...rest,
  })

  const app = (id: AppTrackId) =>
    track(id, { checks: allAt('app-screen'), steps: appSteps(id, values) })

  return {
    'wp-selfhosted': track('wp-selfhosted', {
      checks: WORDPRESS_CHECKS,
      steps: wordpressSteps(values, { dotCom: false }),
      more: WORDPRESS_MORE,
    }),

    'wp-com': track('wp-com', {
      requires: {
        title: 'Requires WordPress Business plan',
        text: 'WordPress.com does not allow plugins on cheaper plans.',
        action: { label: 'No Business plan? Switch to Iframe only', to: 'iframe' },
      },
      checks: WORDPRESS_CHECKS,
      steps: wordpressSteps(values, { dotCom: true }),
      more: WORDPRESS_MORE,
    }),

    wix: track('wix', {
      checks: WIX_CHECKS,
      steps: wixSteps(values),
      more: wixMore(values),
    }),

    custom: track('custom', {
      checks: {
        noReport: 'snippet',
        head: 'render-seo',
        body: 'render-seo',
        sitemap: 'render-seo',
        routing: 'catch-all',
      },
      steps: [
        {
          id: 'snippet',
          title: 'Add the map to the page',
          actions: [
            {
              text: `Choose the map’s height, then paste this into the page at ${values.atlasUrl}, where the map should appear:`,
              choice: 'embed-height',
              snippet: { label: 'Embed snippet', value: snippetPlain, kind: 'html' },
            },
            'Publish the change, then open the page once in your browser so we can find the map.',
          ],
        },
      ],
      more: {
        title: SEO_TITLE,
        intro: 'For your site’s developer. This gives each class its own page in search results.',
        steps: [
          {
            id: 'catch-all',
            title: 'Give every class its own address',
            actions: [
              `Links now look like ${values.atlasUrl}?atlas=/ca/ontario. This step changes them to ${values.atlasUrl}/ca/ontario, which search engines can list.`,
              {
                text: `Make every address that starts with ${values.atlasUrl}/ show the same page as ${values.atlasUrl}, without a redirect. This is usually one of:`,
                items: [
                  'A catch-all route, in a framework such as Next.js, Nuxt or Astro.',
                  'A rewrite rule, in Nginx, Apache or your hosting’s settings.',
                  'A rewrite with status 200, on Netlify or Cloudflare Pages.',
                ],
              },
              {
                text: 'Replace the snippet from step 3 with this one:',
                snippet: {
                  label: 'Embed snippet, with class addresses',
                  value: snippetWithRouting,
                  kind: 'html',
                },
              },
              'Old ?atlas= links will open the main atlas page.',
            ],
          },
          {
            id: 'render-seo',
            title: 'Add each page’s title and text on your server',
            actions: [
              {
                text: `When your server builds ${values.atlasUrl} or any page under it, request that page’s details:`,
                snippet: {
                  label: 'Page details',
                  value: `GET ${cms}/api/atlas/seo?route=/ca/ontario&locale=en&page=${encodeURIComponent(values.pageUrl)}&home=\n${auth}`,
                  kind: 'text',
                },
              },
              {
                text: 'Fill in these values:',
                table: {
                  headings: ['Name', 'What to send'],
                  rows: [
                    [
                      '`route`',
                      `The part of the address after ${values.atlasUrl}, such as \`/ca/ontario\`. For the atlas page itself, send \`/\`.`,
                    ],
                    [
                      '`locale`',
                      `The page’s language, as one of: ${LOCALE_CODES.join(', ')}. Anything else returns an error, so send \`en\` for \`en-GB\`.`,
                    ],
                    [
                      '`page`',
                      'The atlas page’s full address, without the route. If each language has its own atlas page, send the one for that language.',
                    ],
                    [
                      '`home`',
                      'Leave this empty. If your snippet has a `home`, send the same value.',
                    ],
                  ],
                },
              },
              {
                text: 'Add the answer to the page’s HTML:',
                items: [
                  '`title` in the page’s `<title>`.',
                  '`description` in `<meta name="description">`. When it is empty, write your own.',
                  '`canonical` in `<link rel="canonical">`, and each of `alternates` as a `<link rel="alternate">`. When `canonical` is empty, use the page’s own address.',
                  '`openGraph` as `<meta property>` tags.',
                  '`jsonLd` inside `<script type="application/ld+json">`, exactly as it arrives.',
                  '`content` as text beside the map, not inside it: class names, times and addresses.',
                ],
              },
              {
                text: 'Handle these answers differently:',
                items: [
                  'Status 404: show your own “Page not found” page, with status 404.',
                  `A \`canonical\` that is a different address under ${values.pageUrl}: redirect to it, with status 301.`,
                  'Any other error, or no answer within four seconds: show the page with your own title. On every page but the atlas page itself, add `<meta name="robots" content="noindex">`.',
                ],
              },
              'Cache each answer for up to five minutes, per address and language.',
              {
                text: 'Once a day, add the addresses from this list to your sitemap. If there is no answer, keep the last list:',
                snippet: {
                  label: 'Sitemap',
                  value: `GET ${cms}/api/atlas/sitemap?page=${encodeURIComponent(values.pageUrl)}&home=\n${auth}`,
                  kind: 'text',
                },
              },
              {
                text: 'Here is all of it in JavaScript:',
                snippet: {
                  label: 'Example server code',
                  value: customServerTemplate(values),
                  kind: 'javascript',
                },
              },
            ],
          },
        ],
      },
    }),

    squarespace: track('squarespace', {
      caveat: {
        title: 'No search listings',
        text: 'Visitors can share a link to each class, but search engines will list only your atlas page.',
      },
      requires: {
        title: 'Requires Squarespace Core or higher',
        text: 'An older Business or Commerce plan works too.',
        action: { label: 'On Basic or Personal? Switch to Iframe only', to: 'iframe' },
      },
      checks: allAt('snippet'),
      steps: squarespaceSteps(values, snippetPlain),
    }),

    iframe: track('iframe', {
      caveat: {
        title: 'No search listings',
        text: 'Classes get no links or search results of their own. Choose this only if nothing else works.',
      },
      checks: allAt('snippet'),
      steps: [
        {
          id: 'snippet',
          title: 'Add the map',
          actions: [
            'Add an HTML or “embed code” block where the map should appear.',
            {
              text: 'Paste this into it and publish:',
              snippet: { label: 'Embed snippet', value: snippetFramed, kind: 'html' },
            },
          ],
        },
      ],
    }),

    'react-native': app('react-native'),
    swift: app('swift'),
    kotlin: app('kotlin'),
    'other-app': app('other-app'),
  }
}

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
