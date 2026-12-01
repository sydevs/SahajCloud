import path from 'path'
import { fileURLToPath } from 'url'

import { postgresAdapter } from '@payloadcms/db-postgres'
import { nodemailerAdapter } from '@payloadcms/email-nodemailer'
import { nestedDocsPlugin } from '@payloadcms/plugin-nested-docs'
import { seoPlugin } from '@payloadcms/plugin-seo'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig, Config } from 'payload'
import { openapi } from 'payload-oapi'

import { startFixtureLoad } from '@/fixture/gate'
import { REGION_NESTED_DOCS_CONFIG } from '@/lib/atlas/regionTree'
import { CONTACT_EMAIL } from '@/lib/contact'
import { serverEnv, weMeditatePreviewUrl } from '@/lib/env'
import { buildPayloadLocales, DEFAULT_LOCALE } from '@/lib/locales'
import { createWorkerSafeLogger } from '@/lib/logger/workerSafeLogger'
import { SUPPORTED_TIMEZONES } from '@/lib/timezones'
import { reconcileEnglishDefaults } from '@/lib/translations/englishDefaults'
import { TURNSTILE_TOKEN_HEADER } from '@/lib/turnstile/header'
import { PREVIEW_SECRET_HEADER } from '@/lib/utilities/previewSecret'
import { getServerUrl, ownOrigins } from '@/lib/utilities/serverUrl'
import {
  accessPlugin,
  bypassPermissions,
  filterAvailableLocales,
  restrictPayloadSystemEntities,
} from '@/plugins/access'
import { cachePlugin } from '@/plugins/cache'
import { databaseErrorPlugin } from '@/plugins/databaseErrors'
import { buildSmtpTransportOptions, resendAdapter, warnEmailDisabled } from '@/plugins/email'
import { eventImportPlugin } from '@/plugins/eventImport'
import { formsPlugin } from '@/plugins/formBuilder'
import { loginPlugin } from '@/plugins/login'
import { openapiEndpointAuth, scalarPlugin } from '@/plugins/openapi'
import { retryWhilePostgresWakes } from '@/plugins/postgresWake'
import { managersLoginHere, seedPreviewAdmin } from '@/plugins/previewAdmin'
import { previewNoticePlugin } from '@/plugins/previewNotice'
import { sentryPlugin } from '@/plugins/sentry'
import {
  UPLOAD_FILE_SIZE_LIMIT,
  UPLOAD_REQUEST_SIZE_LIMIT,
  UPLOAD_SIZE_LIMIT_MESSAGE,
  storagePlugin,
} from '@/plugins/storage'
import { isProductionDeployment } from '@/plugins/storage/previewIsolation'
import { uploadErrorPlugin } from '@/plugins/uploadErrors'
import { usagePlugin } from '@/plugins/usage'
import { virtualFieldsPlugin } from '@/plugins/virtualFields'
import { writeGuardPlugin } from '@/plugins/writeGuard'

import { collections, Managers } from './collections'
import { payloadJobsOverrides } from './collections/PayloadJobs/PayloadJobs'
import { rootEndpoints } from './endpoints'
import { atlasSchemaClashes, globals, TRANSLATIONS_TARGETS } from './globals'
import { tasks } from './jobs'
import { jobAutoRun } from './jobs/queues'
import { migrations } from './migrations'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const isTestEnvironment = process.env.NODE_ENV === 'test'
const isE2ETest = process.env.E2E_TEST === 'true'
const isProduction = process.env.NODE_ENV === 'production'
const isSeedScript = process.argv.some((value) => value.includes('seeds/'))

const payloadConfig = (overrides?: Partial<Config>) => {
  const serverUrl = getServerUrl()
  const logger = createWorkerSafeLogger(serverEnv.NEXT_PUBLIC_LOG_LEVEL ?? 'info')

  return buildConfig({
    serverURL: serverUrl,
    // ⚠ Response-body switch, NOT a logger setting: on, an unhandled error is
    // returned verbatim with a stack. `NODE_ENV` deliberately — unlike the
    // `isProductionDeployment()` rule below, previews redact too. See
    // `docs/architecture.md` § "What an error body discloses (issue #684)".
    debug: !isProduction,
    // Use one logger implementation everywhere so local, CLI, and server behavior stay aligned.
    logger,
    // Cap relationship-population depth globally. `defaultDepth` (Payload's own
    // default is 2) applies when a request omits `depth`; `maxDepth` (default
    // 10) is the hard ceiling that clamps any explicit `depth` a caller asks
    // for — a guard against runaway edit-view / API over-fetching. The app's
    // own queries never request beyond depth 2, so 3 leaves one level of
    // client headroom. Documented to REST clients as the `depth` param's
    // `maximum` in `@/plugins/openapi/clientReadParametersDocs`. See issue #529.
    defaultDepth: 2,
    maxDepth: 3,
    localization: {
      defaultLocalePublishOption: 'active',
      locales: buildPayloadLocales(),
      defaultLocale: DEFAULT_LOCALE,
      filterAvailableLocales,
    },
    // Lets a global opt into per-locale publish status. The root flag changes
    // nothing on its own: Payload forces `localizeStatus` off per entity unless
    // this is set, and only a global that also sets
    // `versions.drafts.localizeStatus` behaves differently
    // (`dist/globals/config/sanitize.js`). Two do — the Sahaj Atlas and
    // WeMeditate Web translations — so "published in French" becomes a fact
    // `availableLocales` can gate on. It grants no access and hides no field.
    experimental: {
      localizeStatus: true,
    },
    // CORS is intentionally open. Per-client origin enforcement is server-side:
    // `validateClientOriginHook` (usagePlugin) checks each request's Origin/Referer
    // against the client's `site.domain`, and the API key gates access. CORS
    // preflight is anonymous — the browser omits Authorization, so the server
    // cannot return a per-client allowlist at preflight time. `origins: '*'` lets
    // embedded Atlas widgets' preflight succeed on any host page; Payload omits
    // Access-Control-Allow-Credentials for `'*'`, so cookie-based admin sessions
    // stay protected (the static `csrf` list below is unchanged). See #509.
    // `headers` APPENDS to Payload's default allow-list (Authorization etc. stay).
    // Both ride cross-origin requests from the Atlas widget, so each must clear
    // preflight: the live-preview secret on draft reads (#575), and the Turnstile
    // token on every registration and report. ⚠ A header missing here makes the
    // browser drop the request unsent, so nothing reaches this server to log.
    cors: { origins: '*', headers: [PREVIEW_SECRET_HEADER, TURNSTILE_TOKEN_HEADER] },
    // The We Meditate entry is the live-preview origin, whose panel reads drafts with the
    // editor's cookie — not the public site, which sends none.
    csrf: [...ownOrigins(), weMeditatePreviewUrl(), serverEnv.SAHAJATLAS_URL],
    // `routes.admin` stays unset, and so do `admin.routes.account` and
    // `.reset`: the panel's hrefs and `isAdminPath` spell `/admin`, and two
    // `adminUrl()` callers spell the other two (`invite.ts`, `Managers.ts`).
    // Setting any of them fails
    // `tests/int/admin-route-config.int.spec.ts` (#851).
    admin: {
      user: Managers.slug,
      // Widen the timezone picker (and every `timezone: true` companion's enum)
      // to the full IANA set — the Atlas data uses zones beyond Payload's
      // curated default list. Deterministic: see @/lib/timezones.
      timezones: {
        supportedTimezones: SUPPORTED_TIMEZONES,
      },
      importMap: {
        baseDir: path.resolve(dirname),
      },
      meta: {
        // Payload's auto-registered `get /og` renders the `graphics.Icon` slot on
        // the server; ours is a client component, so it 502s (#868). See
        // tests/int/admin-og-image.int.spec.ts.
        defaultOGImageType: 'off',
        titleSuffix: '- Sahaj Cloud',
        description: 'Content for We Meditate & Sahaj Atlas',
        icons: [
          {
            rel: 'icon',
            type: 'image/svg+xml',
            url: '/images/sahaj-cloud.svg',
          },
        ],
      },
      components: {
        providers: [
          {
            path: '@/components/AdminProvider.tsx',
          },
        ],
        beforeNavLinks: ['@/components/admin/ProjectSelector', '@/components/admin/AdminNavLinks'],
        actions: ['@/components/admin/NeedHelpButton'],
        // Non-admin Atlas managers get a custom sidebar; everyone else falls
        // back to DefaultNav inside the component itself. See AtlasNav.
        Nav: '@/components/admin/AtlasNav/AtlasNav',
        graphics: {
          Logo: '@/components/branding/Logo',
          Icon: '@/components/branding/Icon',
        },
        views: {
          analytics: {
            Component: '@/components/admin/AnalyticsView',
            path: '/analytics',
          },
          // The admin homepage, in place of Payload's widget grid: one custom
          // view per project. Takes no `path` — `dashboard` is the key Payload's
          // route resolver looks up for `/admin`.
          dashboard: {
            Component: '@/components/admin/Dashboard/DashboardView',
          },
          map: {
            Component: '@/components/admin/AtlasMapView',
            path: '/map',
          },
        },
      },
      // Disable admin UI in unit test environment (but enable for E2E tests)
      disable: isTestEnvironment && !isE2ETest,
      // Disable auto-login for E2E tests (tests need to authenticate manually)
      autoLogin: !isProduction && !isE2ETest ? { email: CONTACT_EMAIL } : false,
    },
    collections,
    globals,
    // Root-level custom endpoints — for resources that belong to no collection.
    // Everything else is colocated on its owning collection; see
    // `docs/rules/endpoints.md`. The OpenAPI spec derives its root-path
    // exemption from this array (`rootEndpointPathsFrom`), so registering here
    // is all it takes to keep `/api/docs` honest.
    // ⚠ The copy is load-bearing. `sanitizeConfig` pushes Payload's own auth
    // root endpoints onto this array in place, so passing `rootEndpoints`
    // itself would grow the exported constant at boot — and that constant is
    // what `openapi-endpoint-coverage.spec.ts` reads as the list this repo
    // declares.
    endpoints: [...rootEndpoints],
    editor: lexicalEditor(),
    // GraphQL is disabled — this project exposes a REST-only API (see
    // src/app/(payload)/api/[...slug]/route.ts for the REST handler).
    // Disabling here keeps the GraphQL schema-building cost out of Payload's
    // bootstrap and avoids bundling @payloadcms/graphql / graphql into the
    // server bundle.
    graphQL: { disable: true },
    secret: serverEnv.PAYLOAD_SECRET,
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
    // Database configuration — Railway Postgres for every environment.
    // Dev/test/E2E use Drizzle `push` to auto-sync the schema; production runs
    // migrations (`pnpm db:migrate`) instead of push. A PR preview also retries
    // a connection while its sleeping Postgres wakes (`@/plugins/postgresWake`).
    db: retryWhilePostgresWakes(
      postgresAdapter({
        pool: {
          connectionString: serverEnv.DATABASE_URL,
          // Cap the pool so bursts of parallel admin work (e.g. a bulk publish,
          // whose per-doc queries the driver runs concurrently) can't exhaust the
          // Railway Postgres connection limit. Size to that limit divided across
          // running instances — see the pool-sizing notes in
          // `docs/architecture.md`. Tune via DATABASE_POOL_MAX.
          max: serverEnv.DATABASE_POOL_MAX,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 10000,
        },
        push: !isProduction,
        // The preview fixture writes its rows at pinned ids (`src/fixture/`). ⚠ The
        // flag is adapter-wide, so a REST create honours a caller's `id` too — on
        // production that could plant an id ahead of the serial and fail a later
        // insert, which is why production keeps it off.
        allowIDOnCreate: !isProductionDeployment(),
        // Drizzle query logging (SQL + params to the console). Opt-in via
        // DB_QUERY_LOGGING and force-disabled in production — used to capture the
        // query trail behind a slow admin operation in dev/staging (issue #529).
        logger: !isProduction && serverEnv.DB_QUERY_LOGGING,
        // Production runs as a long-running container, so apply any pending
        // migrations in-process on boot (Payload only runs these when
        // NODE_ENV=production). Dev/test use Drizzle `push` above instead.
        prodMigrations: migrations,
      }),
    ),
    // Reconcile the Railway preview's admin account, at a committed constant
    // address, after the migrations above have run. A no-op everywhere else —
    // see the gate's docblock in `@/plugins/previewAdmin` for why each of its
    // two conditions is there, and why production is detected by Railway's
    // environment name rather than NODE_ENV.
    //
    // Then put each translations global's declared English into a database that
    // predates the key — the step that replaced one hand-written data migration
    // per key (`@/lib/translations/englishDefaults`). It never throws: a
    // database missing a word is a far better outcome than a CMS that will not
    // boot.
    //
    // Then start the preview fixture's load, unawaited: `/api/health` reports
    // its progress, and CI waits for `loaded` (`src/fixture/AGENTS.md`).
    onInit: async (payload) => {
      await seedPreviewAdmin(payload)
      // A leaf two atlas fragments both declare: the first one wins, and the
      // two homes are then free to disagree about that key. Reported rather
      // than thrown, because the composition runs at module load where a throw
      // takes the whole app down (`SahajAtlasTranslations/schema.ts`).
      for (const clash of atlasSchemaClashes) {
        payload.logger.error(
          `sy-atlas-translations: "${clash.key}" is declared by both ${clash.kept} and ${clash.dropped}. ${clash.kept}'s declaration is in use.`,
        )
      }
      try {
        await reconcileEnglishDefaults(payload, TRANSLATIONS_TARGETS)
      } catch (error) {
        payload.logger.error({ err: error }, 'English translation defaults not reconciled')
      }
      startFixtureLoad(payload)
    },
    jobs: {
      tasks,
      // A finished job row is the status source behind a meditation transcript
      // — `deleteJobOnComplete: true` dropped it at exactly the moment the
      // reader needs it. `payload-jobs` declares a retention window instead,
      // which is the one thing this override exists to carry.
      deleteJobOnComplete: false,
      jobsCollectionOverrides: payloadJobsOverrides,
      enableConcurrencyControl: true,
      // One entry per queue that runs unattended, and the reason a queue has
      // none, both in `./jobs/queues` — as is why a PR preview runs none.
      autoRun: jobAutoRun(),
    },
    // Email configuration
    // - Test/Import/E2E: disabled, to avoid model conflicts and external services.
    // - Canonical production: Resend.
    // - Anywhere else: SMTP to Mailpit when SMTP_URL is set; otherwise disabled.
    //
    // Production is detected with `isProductionDeployment()` (Railway's
    // environment name), NOT `NODE_ENV`. This is the same distinction storage
    // already makes, and for the same reason: **Railway PR previews also run
    // NODE_ENV=production**, so a NODE_ENV check sent preview mail through
    // Resend to real addresses. Previews inherit RESEND_API_KEY from production
    // and are recreated per PR, so this has to hold in code — variable hygiene
    // on individual preview environments would not survive the next PR.
    //
    // There is deliberately no silent fallback transport. Ethereal used to fill
    // that role, but it deletes messages after a few hours, so a preview link in
    // a PR was dead before review. Mail now goes to Resend (production only), to
    // Mailpit (SMTP_URL set), or nowhere at all with a warning.
    ...(isTestEnvironment || isSeedScript || isE2ETest
      ? {}
      : {
          email: isProductionDeployment()
            ? resendAdapter()
            : serverEnv.SMTP_URL
              ? nodemailerAdapter({
                  defaultFromAddress: 'dev@wemeditate.com',
                  defaultFromName: 'We Meditate Admin (Dev)',
                  transportOptions: buildSmtpTransportOptions(serverEnv.SMTP_URL),
                })
              : warnEmailDisabled(),
        }),
    // Plugins configuration
    // All plugins use `enabled` attribute for conditional loading based on environment
    plugins: [
      // OpenAPI spec generation (disabled in E2E tests)
      openapi({
        openapiVersion: '3.1',
        specEndpoint: '/openapi-raw.json', // Raw spec, filtered version at /openapi.json
        metadata: {
          title: 'Sahaj Cloud API',
          version: '1.0.0',
          description: `REST API for Sahaj Cloud CMS - We Meditate content management.`,
        },
        enabled: !isE2ETest, // Skip in E2E tests
      }),
      openapiEndpointAuth({
        path: '/openapi-raw.json',
        enabled: !isE2ETest,
      }),
      // Scalar API documentation UI (disabled in E2E tests)
      scalarPlugin({
        specEndpoint: '/openapi.json', // Uses our filtered spec (not raw)
        docsUrl: '/docs',
        enabled: !isE2ETest, // Skip in E2E tests
      }),
      // A Postgres cast failure is the caller's mistake: answer 400, not 500.
      // Enabled everywhere, E2E included — it changes what a bad request gets
      // back, which is exactly what an end-to-end run should see.
      databaseErrorPlugin(),
      // At the config root, not inside `storagePlugin`: the error it answers
      // is thrown while the request body is parsed, before any collection or
      // adapter is resolved.
      uploadErrorPlugin(),
      // Bulk class import (#907): the `imports` collection, its job, and the
      // Events hooks that keep an import's status current.
      eventImportPlugin,
      // Sentry error tracking (disabled in E2E tests)
      sentryPlugin({
        captureErrors: [400, 403, 404], // Capture additional error codes
        debug: !isProduction,
        enabled: !isE2ETest, // Skip in E2E tests
      }),
      // File storage: Cloudflare Images/Stream + R2 over S3 (disabled in E2E tests).
      // Also carries the uploading notice (#888), above its own disabled path.
      storagePlugin({
        enabled: !isE2ETest, // Skip in E2E tests
      }),
      // SEO plugin (enabled in all environments)
      seoPlugin({
        collections: ['pages'],
        uploadsCollection: 'images',
        generateTitle: ({ doc }) => `We Meditate — ${doc.title}`,
        generateDescription: ({ doc }) => doc.content,
        tabbedUI: true,
      }),
      // Form builder plugin (enabled in all environments). Configured in
      // `src/plugins/formBuilder`, shared with the test harness.
      formsPlugin(),
      // Usage Plugin: Rate limiting and usage tracking (disabled in E2E tests)
      // Note: 'clients' is auto-excluded as a consumer collection; 'managers' excluded to skip admin users
      usagePlugin({ enabled: !isE2ETest, exclude: ['managers'] }),
      // Write Guard: anti-spam checks (Turnstile header, URL scan, disposable
      // email) on client-originated writes, per the policy map in
      // src/plugins/writeGuard/policies.ts. It now covers the whole public
      // write surface — the one root endpoint that used to call these helpers
      // by hand became the `user-messages` collection (#632).
      writeGuardPlugin(),
      // Nested docs: adds breadcrumbs + uses the region tree's `parent` field
      // (Country → Region → Area → Center). Registered before accessPlugin so
      // the latter sees the injected fields. `parentFieldSlug: 'parent'` tells
      // the plugin Regions defines its own `parent` (in the Details tab, with
      // a level-based filter) so it doesn't inject a duplicate into the sidebar.
      // Config (including the `generateURL` that makes region paths queryable)
      // lives in REGION_NESTED_DOCS_CONFIG, shared with the test harness — which
      // builds its own config, so a plugin configured in only one of the two
      // behaves differently under test than in production.
      nestedDocsPlugin(REGION_NESTED_DOCS_CONFIG),
      // Edge cache (#555): the unified cachePlugin. This registration attaches
      // the best-effort Cloudflare purge-on-write hooks for the collections that
      // back cached reads (no-op unless CLOUDFLARE_ZONE_ID +
      // CLOUDFLARE_CACHE_PURGE_TOKEN are set — safe to ship ahead of the Cache
      // Rule). Read-header emission lives in `src/middleware.ts` (built-in REST
      // reads) + the `publicReadCacheHeaders` decorator (custom endpoints).
      cachePlugin,
      // Put a computed field's stored inputs back into an include-mode
      // `select`, wherever a field declares them (#1084). Late in the list, so
      // a declaring field a plugin above added is collected too; it only
      // appends a `beforeOperation` hook, so nothing after it is affected.
      virtualFieldsPlugin,
      // Say why a live-preview panel is blank, on every entity declaring
      // `admin.livePreview` (#1204). After `formsPlugin`, which declares
      // `user-submissions`' own preview, and before `accessPlugin`.
      previewNoticePlugin,
      // Passwordless sign-in (#837): the magic-link field plus the request and
      // consume endpoints, for every collection the option names. Before
      // accessPlugin, which must stay last.
      // Invitations queue on assignment — except under a seed script, whose bulk
      // writes would otherwise leave production a queue to mail (see the option).
      // `managersLoginHere` resolves the preview exchange (#840); the sign-in
      // page's Server Action reads the same entry.
      // It also wires support impersonation onto the same `managers` entry
      // (`src/plugins/login/impersonation/AGENTS.md`).
      loginPlugin({
        collections: [managersLoginHere()],
        invitations: !isSeedScript,
      }),
      // Access Plugin: Unified RBAC and project visibility (must be LAST to process plugin-created collections)
      accessPlugin({
        enabled: true,
        bypassPermissions,
      }),
    ],
    upload: {
      // Per-chunk stall watchdog (NOT total upload time). Payload's default is
      // 60s, which large audio uploads on slow/unstable connections can exceed
      // → unhandled "Upload timeout" rejection (SAHAJCLOUD-40). 5 min gives
      // generous slack. The Railway/Cloudflare hops don't impose this; it's
      // purely Payload's default. See plans/...luminous-dusk.md (Track A).
      uploadTimeout: 300000,
      // `tests/unit/next-config-body-limit.spec.ts` pins these against
      // `next.config.ts`'s cap and the per-category limits (#939).
      requestSizeLimit: UPLOAD_REQUEST_SIZE_LIMIT,
      // Payload's own wording for this gate names no size, and the admin shows
      // it verbatim.
      responseOnLimit: UPLOAD_SIZE_LIMIT_MESSAGE,
      limits: {
        // The only per-file ceiling Payload enforces. `CollectionConfig.upload`
        // takes no `limits`, and the parser reads this root config alone
        // (`payload/dist/utilities/addDataAndFileToRequest.js`). A lower
        // per-category ceiling is `FILE_SIZE_LIMITS`, in the adapter (#939).
        fileSize: UPLOAD_FILE_SIZE_LIMIT,
      },
    },
    // Allow overrides (especially important for test database URIs)
    ...overrides,
    // Payload adds its own `payload-*` collections after accessPlugin has run,
    // so their access is set on the sanitized config (systemEntities.ts).
  }).then(restrictPayloadSystemEntities)
}

export { payloadConfig }
export default payloadConfig()
