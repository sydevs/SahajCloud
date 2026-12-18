import type { InstallValues } from './templates'

import type { AppTrackId } from '@/lib/clients/site'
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
import {
  allAt,
  type CheckRouting,
  type FollowOn,
  type Notice,
  type Step,
  type Track,
  type TrackMeta,
  TRACK_META,
  type TrackId,
} from './trackMeta'

/**
 * What a volunteer is asked to do, per platform, as data (#1055).
 *
 * One non-technical volunteer per site, so: one action per line, the exact menu name, every
 * value prefilled, an id a failing check can name, and no step asking for a check by hand. A
 * working map first, listings second (`Track.more`); `tests/unit/install-steps.spec.ts` pins that.
 */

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

/** The custom track's checks: the snippet answers for the report, the server for the search signals. */
const CUSTOM_CHECKS: CheckRouting = {
  noReport: 'snippet',
  head: 'render-seo',
  body: 'render-seo',
  sitemap: 'render-seo',
  routing: 'catch-all',
}

/** The custom track's steps: paste the snippet in. */
function customSteps(values: InstallValues): Step[] {
  const snippet = widgetSnippet(values, { routing: false })
  return [
    {
      id: 'snippet',
      title: 'Add the map to the page',
      actions: [
        {
          text: `Choose the map’s height, then paste this into the page at ${values.atlasUrl}, where the map should appear:`,
          choice: 'embed-height',
          snippet: { label: 'Embed snippet', value: snippet, kind: 'html' },
        },
        'Publish the change, then open the page once in your browser so we can find the map.',
      ],
    },
  ]
}

/** The custom track's step 4: the server-side half that gives each class its own page. */
function customMore(values: InstallValues): FollowOn {
  const cms = values.cmsUrl.replace(/\/+$/, '')
  const auth = `Authorization: clients API-Key ${values.apiKey}`
  const snippetWithRouting = widgetSnippet(values, { routing: true })
  return {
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
                ['`home`', 'Leave this empty. If your snippet has a `home`, send the same value.'],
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
  }
}

/** Every track, prefilled from one record's own key and, for a website, its chosen address. */
export function tracksFor(values: InstallValues): Record<TrackId, Track> {
  const snippetPlain = widgetSnippet(values, { routing: false })
  const snippetFramed = widgetSnippet(values, { routing: false, locale: true })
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
      checks: CUSTOM_CHECKS,
      steps: customSteps(values),
      more: customMore(values),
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
