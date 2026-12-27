import { serverEnv } from '@/lib/env/server'

import { at } from './at'
import { ID } from './ids'
import { MANAGER_IDS } from './managers'
import { REGION_IDS } from './regions'
import { fixture } from './types'

/** What an app's map reports: the atlas's own page, opened in a WebView. */
const appOpened = (lastSeen: string, { channel = false } = {}) => ({
  [new URL('/', serverEnv.SAHAJATLAS_URL).href]: {
    mode: 'inline' as const,
    topLevel: true,
    urlWritable: true,
    paramPersisted: true,
    routing: 'path' as const,
    channel,
    lastSeen,
  },
})

export const CLIENT_IDS = {
  appOnly: 1_022_004,
  mixed: 1_022_005,
  dormant: 1_022_006,
  hosted: 1_022_007,
  emptyRegion: 1_022_008,
  tooSmall: 1_022_009,
  movedSite: 1_022_010,
  atlasApp: 1_022_011,
  quietApp: 1_022_012,
  unconnectedApp: 1_022_013,
  unopenedApp: 1_022_014,
  otherApp: 1_022_015,
} as const

export default fixture('clients', [
  // An installed, verified embed that owns its region: the finished end of the Install tab.
  {
    id: ID.clients.first,
    data: {
      label: 'Fixture Vasanta Community Site',
      type: 'website',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022001',
      notes: 'Install complete: embed verified, owns the country atlas links.',
      // The Legacy section an admin sees and a listed manager does not (#1231).
      legacyId: 3041,
      legacyData: {
        site_id: 3041,
        contact_name: 'Rafael Quintero',
        contact_email: 'rafael.import@fixture-vasanta.invalid',
        contact_phone: '+000 555 0188',
      },
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.regionManager, ID.managers.admin],
      region: ID.regions.country,
      title: 'Vasanta Meditation',
      supportEmail: 'hello@fixture-vasanta.invalid',
      logo: ID.images.logo,
      color1: '#1E6C71',
      color2: '#5E98BA',
      color3: '#D8735A',
      language: 'en',
      site: {
        domain: 'classes.fixture-vasanta.example.invalid',
        page: '/classes',
        track: 'custom',
      },
      mailingList: {
        provider: 'mailchimp',
        listId: 'fixture-audience-1',
        apiKey: 'fixture-not-a-real-key-1',
        doubleOptIn: true,
      },
      canonical: {
        owned: true,
        nextVerifyAt: at({ days: 1, hour: 3 }),
      },
      systemMeta: {
        // Every page the nightly check loaded (sydevs/SahajAtlasWeb#667), one in each state
        // "Your map pages" reports: English has a second page beside the atlas address, German
        // two (its first query-routed), so both offer a choice; French failed its last check but
        // counts, and is the SEO answer's `fr` alternate; Spanish failed three and counts no more.
        pages: {
          // The atlas address itself.
          'https://classes.fixture-vasanta.example.invalid/classes': {
            verified: {
              domain: 'classes.fixture-vasanta.example.invalid',
              mount: '/classes',
              widgetVersion: 12,
              at: at({ days: -2, hour: 3 }),
              locale: 'en',
              base: '/classes',
              home: null,
            },
            failureCount: 0,
            attempts: [
              { at: at({ days: -2, hour: 3 }), status: 'verified' },
              { at: at({ days: -3, hour: 3 }), status: 'inconclusive', reason: 'quota' },
            ],
            routingProbe: { at: at({ days: -2, hour: 3 }), verdict: 'path', failedAttempts: 0 },
            seo: {
              at: at({ days: -2, hour: 3 }),
              results: [
                { route: '/', check: 'title', status: 'pass' },
                { route: '/', check: 'canonical', status: 'pass' },
                { route: '/', check: 'json-ld', status: 'pass' },
                { route: '/', check: 'body', status: 'pass' },
                {
                  route: '/fixture-harbourton',
                  check: 'sitemap',
                  status: 'fail',
                  detail: 'Not listed in robots.txt.',
                },
              ],
            },
          },
          'https://classes.fixture-vasanta.example.invalid/harbourton': {
            verified: {
              domain: 'classes.fixture-vasanta.example.invalid',
              mount: '/harbourton',
              widgetVersion: 12,
              at: at({ days: -2, hour: 3 }),
              locale: 'en',
              base: '/harbourton',
              home: '/fixture-vasanta/fixture-northmarch/fixture-harbourton',
            },
            failureCount: 0,
            attempts: [{ at: at({ days: -2, hour: 3 }), status: 'verified' }],
            routingProbe: { at: at({ days: -2, hour: 3 }), verdict: 'path', failedAttempts: 0 },
          },
          'https://classes.fixture-vasanta.example.invalid/fr/cours': {
            verified: {
              domain: 'classes.fixture-vasanta.example.invalid',
              mount: '/fr/cours',
              widgetVersion: 12,
              at: at({ days: -2, hour: 3 }),
              locale: 'fr',
              base: '/fr/cours',
              home: null,
            },
            failureCount: 1,
            attempts: [
              { at: at({ days: -1, hour: 3 }), status: 'failed', reason: 'marker-absent' },
              { at: at({ days: -2, hour: 3 }), status: 'verified' },
            ],
            routingProbe: { at: at({ days: -2, hour: 3 }), verdict: 'path', failedAttempts: 0 },
          },
          'https://classes.fixture-vasanta.example.invalid/es/clases': {
            verified: {
              domain: 'classes.fixture-vasanta.example.invalid',
              mount: '/es/clases',
              widgetVersion: 12,
              at: at({ days: -4, hour: 3 }),
              locale: 'es',
              base: '/es/clases',
              home: null,
            },
            failureCount: 3,
            attempts: [
              { at: at({ days: -1, hour: 3 }), status: 'failed', reason: 'marker-absent' },
              { at: at({ days: -2, hour: 3 }), status: 'failed', reason: 'marker-absent' },
              { at: at({ days: -3, hour: 3 }), status: 'failed', reason: 'http' },
              { at: at({ days: -4, hour: 3 }), status: 'verified' },
            ],
            routingProbe: { at: at({ days: -4, hour: 3 }), verdict: 'path', failedAttempts: 0 },
          },
          'https://classes.fixture-vasanta.example.invalid/de/kurse': {
            verified: {
              domain: 'classes.fixture-vasanta.example.invalid',
              mount: '/de/kurse',
              widgetVersion: 12,
              at: at({ days: -2, hour: 3 }),
              locale: 'de',
              base: '/de/kurse',
              home: null,
            },
            failureCount: 0,
            attempts: [{ at: at({ days: -2, hour: 3 }), status: 'verified' }],
            routingProbe: { at: at({ days: -2, hour: 3 }), verdict: 'query', failedAttempts: 3 },
          },
          'https://classes.fixture-vasanta.example.invalid/de/hafenstadt': {
            verified: {
              domain: 'classes.fixture-vasanta.example.invalid',
              mount: '/de/hafenstadt',
              widgetVersion: 12,
              at: at({ days: -1, hour: 3 }),
              locale: 'de',
              base: '/de/hafenstadt',
              home: '/fixture-vasanta/fixture-northmarch/fixture-harbourton',
            },
            failureCount: 0,
            attempts: [{ at: at({ days: -1, hour: 3 }), status: 'verified' }],
            routingProbe: { at: at({ days: -1, hour: 3 }), verdict: 'path', failedAttempts: 0 },
          },
        },
        embedMetadata: {
          'https://classes.fixture-vasanta.example.invalid/classes': {
            mode: 'inline',
            topLevel: true,
            urlWritable: true,
            paramPersisted: false,
            routing: 'path',
            locale: 'en',
            base: '/classes',
            home: null,
            lastSeen: at({ days: -1, hour: 9 }),
          },
          'https://classes.fixture-vasanta.example.invalid/fr/cours': {
            mode: 'inline',
            topLevel: true,
            urlWritable: true,
            paramPersisted: true,
            routing: 'path',
            locale: 'fr',
            base: '/fr/cours',
            home: null,
            lastSeen: at({ days: -1, hour: 10 }),
          },
          'https://classes.fixture-vasanta.example.invalid/harbourton': {
            mode: 'inline',
            topLevel: true,
            urlWritable: true,
            paramPersisted: true,
            routing: 'path',
            locale: 'en',
            base: '/harbourton',
            home: '/fixture-vasanta/fixture-northmarch/fixture-harbourton',
            lastSeen: at({ days: -1, hour: 8 }),
          },
          'https://classes.fixture-vasanta.example.invalid/de/kurse': {
            mode: 'inline',
            topLevel: true,
            urlWritable: true,
            paramPersisted: true,
            routing: 'path',
            locale: 'de',
            base: '/de/kurse',
            home: null,
            lastSeen: at({ days: -1, hour: 11 }),
          },
          'https://classes.fixture-vasanta.example.invalid/de/hafenstadt': {
            mode: 'inline',
            topLevel: true,
            urlWritable: true,
            paramPersisted: true,
            routing: 'path',
            locale: 'de',
            base: '/de/hafenstadt',
            home: '/fixture-vasanta/fixture-northmarch/fixture-harbourton',
            lastSeen: at({ days: -1, hour: 12 }),
          },
          // Reported, not yet verified: the Install tab lists it as awaiting the overnight check.
          'https://classes.fixture-vasanta.example.invalid/it/corsi': {
            mode: 'inline',
            topLevel: true,
            urlWritable: true,
            paramPersisted: true,
            routing: 'path',
            locale: 'it',
            base: '/it/corsi',
            home: null,
            lastSeen: at({ days: 0, hour: 7 }),
          },
          'https://classes.fixture-vasanta.example.invalid/events': {
            mode: 'iframe',
            topLevel: false,
            urlWritable: false,
            paramPersisted: false,
            routing: 'query',
            lastSeen: at({ days: -6, hour: 14 }),
          },
        },
        // Pages the site itself names, which nobody has opened (#1414). Dutch has no report
        // at all, so "Your map pages" lists it as Pending from the nomination alone; German's
        // page is also nominated and already verified, so it must still be listed once.
        nominatedPages: {
          'https://classes.fixture-vasanta.example.invalid/nl/lessen': {
            locale: 'nl',
            lastSeen: at({ days: 0, hour: 7 }),
          },
          'https://classes.fixture-vasanta.example.invalid/de/kurse': {
            locale: 'de',
            lastSeen: at({ days: 0, hour: 7 }),
          },
        },
      },
      usage: {
        dailyRequests: 140,
        peakDailyRequests: 920,
        totalRequests: 15400,
        highUsageDays: 2,
        lastRequestAt: at({ days: 0, hour: 8 }),
        lastHighUsageAt: at({ days: -20, hour: 11 }),
        firstRequestAt: at({ days: -120, hour: 10 }),
      },
    },
  },
  // Install begun and failing: the widget reported its page, and the checks then could not find
  // it there. Without the report the Install tab reads "Not installed yet", not failed.
  {
    id: ID.clients.second,
    data: {
      label: 'Fixture Harbourton Centre',
      type: 'website',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022002',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.regionManager],
      region: ID.regions.city,
      title: 'Harbourton Meditation Centre',
      color1: '#2F5D8A',
      language: 'es',
      site: {
        domain: 'harbourton-centre.example.invalid',
        page: '/?p=42',
        track: 'wp-selfhosted',
      },
      mailingList: {
        provider: 'brevo',
        listId: 'fixture-list-2',
        apiKey: 'fixture-not-a-real-key-2',
      },
      canonical: {
        owned: false,
        nextVerifyAt: at({ days: 0, hour: 3 }),
      },
      systemMeta: {
        pages: {
          'https://harbourton-centre.example.invalid/?p=42': {
            verified: null,
            failureCount: 2,
            attempts: [
              { at: at({ days: -1, hour: 3 }), status: 'failed', reason: 'http' },
              { at: at({ days: -2, hour: 3 }), status: 'failed', reason: 'marker-absent' },
            ],
          },
        },
        embedMetadata: {
          'https://harbourton-centre.example.invalid/?p=42': {
            mode: 'inline',
            topLevel: true,
            urlWritable: true,
            paramPersisted: true,
            routing: 'query',
            lastSeen: at({ days: -3, hour: 15 }),
          },
        },
      },
      usage: { dailyRequests: 12, totalRequests: 310, firstRequestAt: at({ days: -9, hour: 15 }) },
    },
  },
  {
    id: ID.clients.third,
    data: {
      label: 'Fixture Saltmere Group',
      type: 'website',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022003',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.admin, ID.managers.eventManager],
      region: REGION_IDS.citySecond,
      title: 'Saltmere Meditation',
      language: 'de',
      site: {
        domain: 'saltmere-meditation.example.invalid',
        page: '/map',
        track: 'wix',
      },
      mailingList: {
        provider: 'klaviyo',
        listId: 'fixture-list-3',
        apiKey: 'fixture-not-a-real-key-3',
      },
      // A live Wix site whose pages are English while its setting says German: the
      // Install tab marks the language picker, not a router step.
      canonical: {
        owned: false,
        nextVerifyAt: at({ days: 2, hour: 3 }),
      },
      systemMeta: {
        pages: {
          'https://saltmere-meditation.example.invalid/map': {
            verified: {
              domain: 'saltmere-meditation.example.invalid',
              mount: '/map',
              widgetVersion: 12,
              at: at({ days: -1, hour: 3 }),
            },
            failureCount: 0,
            attempts: [
              { at: at({ days: -1, hour: 3 }), status: 'verified' },
              { at: at({ days: -2, hour: 3 }), status: 'inconclusive', reason: 'bot-challenge' },
            ],
            routingProbe: { at: at({ days: -1, hour: 3 }), verdict: 'query', failedAttempts: 1 },
            seo: {
              at: at({ days: -1, hour: 3 }),
              results: [
                { route: '/', check: 'title', status: 'pass' },
                { route: '/', check: 'canonical', status: 'pass' },
                { route: '/', check: 'json-ld', status: 'pass' },
                { route: '/', check: 'body', status: 'pass' },
                {
                  route: '/',
                  check: 'language',
                  status: 'fail',
                  detail:
                    'Your site is in English, but “Language of your site” says German, so search engines get German class pages.',
                },
              ],
            },
          },
        },
        embedMetadata: {
          'https://saltmere-meditation.example.invalid/map': {
            mode: 'inline',
            topLevel: true,
            urlWritable: true,
            paramPersisted: true,
            routing: 'query',
            lastSeen: at({ days: -1, hour: 3 }),
          },
        },
      },
    },
  },
  {
    id: CLIENT_IDS.appOnly,
    data: {
      label: 'Fixture Mobile App',
      type: 'app',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022004',
      notes: 'An app key: no site, no atlas.',
      roles: ['wemeditate-app-client'],
      managers: [ID.managers.admin],
      usage: { dailyRequests: 4200, peakDailyRequests: 9800, totalRequests: 3100000 },
    },
  },
  {
    id: CLIENT_IDS.mixed,
    data: {
      label: 'Fixture Orchard Web and Atlas',
      type: 'website',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022005',
      roles: ['wemeditate-web-client', 'sahaj-atlas-client'],
      managers: [MANAGER_IDS.programManager],
      region: REGION_IDS.unmanagedCity,
      language: 'fr',
      site: {
        domain: 'orchard-yoga.example.invalid',
        page: '/classes',
        track: 'squarespace',
      },
      mailingList: {
        provider: 'cleverreach',
        clientId: 'fixture-cr-client',
        listId: 'fixture-group-5',
        apiKey: 'fixture-not-a-real-key-5',
        doubleOptIn: true,
        doiFlowId: 'fixture-flow-5',
      },
      canonical: { owned: false },
    },
  },
  {
    id: CLIENT_IDS.dormant,
    data: {
      label: 'Fixture Dormant Iframe Site',
      type: 'website',
      enabled: false,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022006',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.inactive],
      // An iframe cannot give a class its own link, so its region's links can't lead here.
      region: REGION_IDS.unmanagedCity,
      site: {
        domain: 'dormant-iframe.example.invalid',
        page: '/atlas',
        track: 'iframe',
        embed: { height: '640px', theme: 'dark' },
      },
      canonical: { owned: false },
    },
  },
  // The one website with no API key: its Install tab asks for one.
  {
    id: CLIENT_IDS.hosted,
    data: {
      label: 'Fixture Hosted Blog Site',
      type: 'website',
      enabled: true,
      enableAPIKey: false,
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.eventManager],
      region: REGION_IDS.unmanagedRegion,
      site: {
        domain: 'fixture-blog.example.invalid',
        page: '/atlas',
        track: 'wp-com',
      },
      canonical: { owned: false },
    },
  },
  // Verified in a box too small to browse in (#1264): the Install tab's size warning, which is
  // the one thing wrong with an otherwise finished install.
  {
    id: CLIENT_IDS.tooSmall,
    data: {
      label: 'Fixture Narrowfield Sidebar Site',
      type: 'website',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022009',
      notes: 'Install complete, but the embed is 220x640 px — too narrow for the atlas.',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.regionManager],
      region: REGION_IDS.unmanagedCountry,
      title: 'Narrowfield Meditation',
      language: 'en',
      site: {
        domain: 'narrowfield-classes.example.invalid',
        page: '/meditation-classes',
        track: 'wp-selfhosted',
      },
      canonical: {
        owned: true,
        nextVerifyAt: at({ days: 1, hour: 3 }),
      },
      systemMeta: {
        pages: {
          'https://narrowfield-classes.example.invalid/meditation-classes': {
            verified: {
              domain: 'narrowfield-classes.example.invalid',
              mount: '/meditation-classes',
              widgetVersion: 3,
              tooSmall: { width: 220, height: 640 },
              at: at({ days: -1, hour: 3 }),
            },
            failureCount: 0,
            attempts: [{ at: at({ days: -1, hour: 3 }), status: 'verified' }],
            routingProbe: { at: at({ days: -1, hour: 3 }), verdict: 'path', failedAttempts: 0 },
            seo: {
              at: at({ days: -1, hour: 3 }),
              results: [
                { route: '/', check: 'title', status: 'pass' },
                { route: '/', check: 'canonical', status: 'pass' },
                { route: '/', check: 'json-ld', status: 'pass' },
                { route: '/', check: 'body', status: 'pass' },
              ],
            },
          },
        },
        embedMetadata: {
          'https://narrowfield-classes.example.invalid/meditation-classes': {
            mode: 'inline',
            topLevel: true,
            urlWritable: true,
            paramPersisted: true,
            routing: 'path',
            lastSeen: at({ days: 0, hour: 7 }),
          },
        },
      },
      usage: { dailyRequests: 31, totalRequests: 2400, firstRequestAt: at({ days: -40, hour: 9 }) },
    },
  },
  // Set up before its first class: the Atlas tab's preview has nothing to draw.
  {
    id: CLIENT_IDS.emptyRegion,
    data: {
      label: 'Fixture Wellspring Circle',
      type: 'website',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022008',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.regionManager],
      region: REGION_IDS.cityEmpty,
      title: 'Wellspring Meditation',
      color1: '#6B4E9B',
      language: 'en',
      site: {
        domain: 'wellspring-circle.example.invalid',
        page: '/classes',
        track: 'custom',
      },
      canonical: { owned: false },
    },
  },
  // Confirmed for a region the first row still holds: an admin’s "Make this website official".
  {
    id: CLIENT_IDS.movedSite,
    data: {
      label: 'Fixture Vasanta New Website',
      type: 'website',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022010',
      notes: 'Replaces the Vasanta community site, which still holds the country’s links.',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.regionManager],
      region: ID.regions.country,
      title: 'Vasanta Yoga',
      language: 'en',
      site: {
        domain: 'new.fixture-vasanta.example.invalid',
        page: '/classes',
        track: 'custom',
      },
      canonical: {
        owned: false,
        nextVerifyAt: at({ days: 1, hour: 3 }),
      },
      systemMeta: {
        pages: {
          'https://new.fixture-vasanta.example.invalid/classes': {
            verified: {
              domain: 'new.fixture-vasanta.example.invalid',
              mount: '/classes',
              widgetVersion: 12,
              at: at({ days: -1, hour: 3 }),
              locale: 'en',
              base: '/classes',
              home: null,
            },
            seo: {
              at: at({ days: -1, hour: 3 }),
              results: [
                { route: '/', check: 'title', status: 'pass' },
                { route: '/', check: 'canonical', status: 'pass' },
                { route: '/', check: 'json-ld', status: 'pass' },
                { route: '/', check: 'body', status: 'pass' },
              ],
            },
            failureCount: 0,
            attempts: [{ at: at({ days: -1, hour: 3 }), status: 'verified' }],
            routingProbe: { at: at({ days: -1, hour: 3 }), verdict: 'path', failedAttempts: 0 },
          },
        },
        embedMetadata: {
          'https://new.fixture-vasanta.example.invalid/classes': {
            mode: 'inline',
            topLevel: true,
            urlWritable: true,
            paramPersisted: true,
            routing: 'path',
            locale: 'en',
            base: '/classes',
            home: null,
            lastSeen: at({ days: -1, hour: 9 }),
          },
        },
      },
    },
  },
  // An app showing the atlas, with Share connected: the finished end of an app's Install tab.
  {
    id: CLIENT_IDS.atlasApp,
    data: {
      label: 'Fixture Stillwater App',
      type: 'app',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022011',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.regionManager],
      region: ID.regions.country,
      title: 'Stillwater',
      supportEmail: 'hello@fixture-stillwater.invalid',
      color1: '#3B6B4F',
      site: { track: 'react-native' },
      systemMeta: {
        embedMetadata: appOpened(at({ days: -1, hour: 18 }), { channel: true }),
      },
      usage: {
        dailyRequests: 310,
        totalRequests: 42000,
        firstRequestAt: at({ days: -90, hour: 9 }),
      },
    },
  },
  // Nobody has opened its map past `APP_QUIET_DAYS`, so its managers and admins are asked about it.
  {
    id: CLIENT_IDS.quietApp,
    data: {
      label: 'Fixture Evening Bell App',
      type: 'app',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022012',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.regionManager],
      site: { track: 'kotlin' },
      systemMeta: {
        embedMetadata: appOpened(at({ days: -75, hour: 12 })),
      },
    },
  },
  // Its map opens, but Share and downloads are not connected.
  {
    id: CLIENT_IDS.unconnectedApp,
    data: {
      label: 'Fixture Quiet Harbour App',
      type: 'app',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022013',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.regionManager],
      site: { track: 'swift' },
      systemMeta: {
        embedMetadata: appOpened(at({ days: -2, hour: 10 })),
      },
    },
  },
  // Nobody has opened its map, and its framework is not chosen: the start of an app's Install tab.
  {
    id: CLIENT_IDS.unopenedApp,
    data: {
      label: 'Fixture First Light App',
      type: 'app',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022014',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.regionManager],
    },
  },
  // Built with none of the listed frameworks, so its guide says what to do in words.
  {
    id: CLIENT_IDS.otherApp,
    data: {
      label: 'Fixture Low Meadow App',
      type: 'app',
      enabled: true,
      enableAPIKey: true,
      apiKey: 'fixture-client-key-1022015',
      roles: ['sahaj-atlas-client'],
      managers: [ID.managers.regionManager],
      site: { track: 'other-app' },
    },
  },
])
