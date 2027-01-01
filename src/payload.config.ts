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
import { readinessMarkerSchema } from '@/lib/embedVerification/readinessMarker'
import { serverEnv, weMeditatePreviewUrl } from '@/lib/env'
import { buildPayloadLocales, DEFAULT_LOCALE } from '@/lib/locales'
import { createWorkerSafeLogger } from '@/lib/logger/workerSafeLogger'
import { SUPPORTED_TIMEZONES } from '@/lib/timezones'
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
import { draftStatusPlugin } from '@/plugins/draftStatus'
import { buildSmtpTransportOptions, resendAdapter, warnEmailDisabled } from '@/plugins/email'
import { eventImportPlugin } from '@/plugins/eventImport'
import { formsPlugin } from '@/plugins/formBuilder'
import { loginPlugin } from '@/plugins/login'
import { openapiEndpointAuth, openapiOptions, scalarPlugin } from '@/plugins/openapi'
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
import { translatableFieldsPlugin } from '@/plugins/translatableFields'
import { treeListPlugin } from '@/plugins/treeList'
import { uploadErrorPlugin } from '@/plugins/uploadErrors'
import { usagePlugin } from '@/plugins/usage'
import { virtualFieldsPlugin } from '@/plugins/virtualFields'
import { writeGuardPlugin } from '@/plugins/writeGuard'

import { collections, Managers } from './collections'
import { payloadJobsOverrides } from './collections/PayloadJobs/PayloadJobs'
import { rootEndpoints } from './endpoints'
import { globals } from './globals'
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
    // Cap relationship-population depth globally: `defaultDepth` when a request
    // omits `depth`, `maxDepth` as the hard clamp on any explicit one, against
    // runaway edit-view and API over-fetching (#529). The app never asks beyond
    // depth 2. `@/lib/openapi/clientReadParametersDocs` publishes 3 to clients.
    defaultDepth: 2,
    maxDepth: 3,
    localization: {
      defaultLocalePublishOption: 'active',
      locales: buildPayloadLocales(),
      defaultLocale: DEFAULT_LOCALE,
      filterAvailableLocales,
    },
    // Lets a global opt into per-locale publish status. The root flag changes
    // nothing alone: Payload forces `localizeStatus` off per entity unless this is
    // set (`dist/globals/config/sanitize.js`), so only a global also setting
    // `versions.drafts.localizeStatus` differs. It grants no access, hides no field.
    experimental: {
      localizeStatus: true,
    },
    // The list's `_status` pill for a draft over a published version, worded like
    // the Atlas dashboard's item for the same state. Only that cell reads the key.
    i18n: {
      translations: { en: { version: { draftHasPublishedVersion: 'Unpublished edits' } } },
    },
    // CORS is open because preflight is anonymous — the browser omits
    // Authorization — so no per-client allowlist can be returned then. Enforcement
    // is server-side in `validateClientOriginHook`, and Payload omits
    // Access-Control-Allow-Credentials for `'*'`, so admin sessions stay safe (#509).

    // `headers` APPENDS to Payload's default allow-list. Both ride cross-origin
    // requests from the Atlas widget and so must clear preflight: the live-preview
    // secret on draft reads (#575), and the Turnstile token on registrations and
    // reports. ⚠ A header missing here makes the browser drop the request unsent.
    cors: { origins: '*', headers: [PREVIEW_SECRET_HEADER, TURNSTILE_TOKEN_HEADER] },
    // The We Meditate entry is the live-preview origin, whose panel reads drafts with the
    // editor's cookie — not the public site, which sends none.
    csrf: [...ownOrigins(), weMeditatePreviewUrl(), serverEnv.SAHAJATLAS_URL],
    // `routes.admin` stays unset, and so do `admin.routes.account` and `.reset`:
    // the panel's hrefs and `isAdminPath` spell `/admin`, and two `adminUrl()`
    // callers spell the other two (`invite.ts`, `Managers.ts`). Setting any of
    // them fails `tests/int/admin-route-config.int.spec.ts` (#851).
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
    // For resources that belong to no collection; everything else is colocated
    // (`docs/rules/endpoints.md`). ⚠ The copy is load-bearing: `sanitizeConfig`
    // pushes Payload's own auth endpoints onto this array in place, growing the
    // constant the OpenAPI exemption reads until it publishes `/api/access`.
    endpoints: [...rootEndpoints],
    editor: lexicalEditor(),
    // GraphQL is disabled — this project exposes a REST-only API, handled by
    // src/app/(payload)/api/[...slug]/route.ts. Disabling keeps the schema-build
    // cost out of Payload's bootstrap and @payloadcms/graphql out of the bundle.
    graphQL: { disable: true },
    secret: serverEnv.PAYLOAD_SECRET,
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
      // The widget's readiness marker is a cross-repo wire shape no column holds, and this file
      // is the one SahajAtlasWeb syncs — so generating its interface here is what keeps the two
      // repos reading one declaration of it (#1264).
      schema: [
        ({ jsonSchema }) => ({
          ...jsonSchema,
          definitions: { ...jsonSchema.definitions, ReadinessMarker: readinessMarkerSchema },
        }),
      ],
    },
    // Database configuration — Railway Postgres for every environment.
    // Dev/test/E2E use Drizzle `push` to auto-sync the schema; production runs
    // migrations (`pnpm db:migrate`) instead of push. A PR preview also retries
    // a connection while its sleeping Postgres wakes (`@/plugins/postgresWake`).
    db: retryWhilePostgresWakes(
      postgresAdapter({
        pool: {
          connectionString: serverEnv.DATABASE_URL,
          // Cap the pool so bursts of parallel admin work (a bulk publish runs its
          // per-doc queries concurrently) can't exhaust the Railway Postgres
          // connection limit. Size to that limit divided across running instances —
          // the pool-sizing notes in `docs/architecture.md`. Tune DATABASE_POOL_MAX.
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
    // Reconcile the Railway preview's admin account at a committed constant
    // address, after the migrations above — a no-op everywhere else, and its
    // conditions carry their own why (`@/plugins/previewAdmin`). Then start the
    // fixture load, unawaited: `/api/health` reports it (`src/fixture/AGENTS.md`).
    onInit: async (payload) => {
      await seedPreviewAdmin(payload)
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
    // Production is Railway's environment name, NOT `NODE_ENV`: **Railway PR
    // previews also run NODE_ENV=production** and inherit RESEND_API_KEY, so a
    // NODE_ENV check sent preview mail through Resend to real addresses. There is
    // deliberately no fallback transport — Ethereal deleted mail before review.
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
      // First, so every plugin below sees a translatable field as the rows and
      // the computed field it becomes (`src/plugins/translatableFields`).
      translatableFieldsPlugin,
      // OpenAPI spec generation (disabled in E2E tests)
      openapi({
        ...openapiOptions,
        specEndpoint: '/openapi-raw.json', // Raw spec, filtered version at /openapi.json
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
      // Anti-spam checks (Turnstile header, URL scan, disposable email) on
      // client-originated writes, per the policy map in
      // src/plugins/writeGuard/policies.ts. It covers the whole public write
      // surface: the last root endpoint became the `user-messages` collection (#632).
      writeGuardPlugin(),
      // Breadcrumbs over the region tree's own `parent` field (Country → Region →
      // Area → Center). Before accessPlugin, so that sees the injected fields.
      // REGION_NESTED_DOCS_CONFIG is shared with the test harness, which builds its
      // own config — configure one side only and test and production diverge.
      nestedDocsPlugin(REGION_NESTED_DOCS_CONFIG),
      // Edge cache (#555). This registration attaches the best-effort Cloudflare
      // purge-on-write hooks for the collections behind cached reads — a no-op off
      // production, or without CLOUDFLARE_ZONE_ID + CLOUDFLARE_API_KEY. Read headers
      // come from `src/middleware.ts` and the `publicReadCacheHeaders` decorator.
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
      // `_status` as a pill in the lists of every collection with drafts. After every plugin
      // that adds a collection.
      draftStatusPlugin,
      // The list view, page size and select API of every collection declaring
      // `admin.custom.tree`, applied as one set (`src/plugins/treeList`).
      treeListPlugin,
      // Passwordless sign-in (#837): the magic-link field, plus the request and
      // consume endpoints for every collection the option names. `managersLoginHere`
      // resolves the preview exchange (#840) and carries support impersonation
      // (`src/plugins/login/impersonation/AGENTS.md`).
      loginPlugin({
        collections: [managersLoginHere()],
        // Off under a seed script, whose bulk writes would otherwise leave
        // production a queue of invitations to mail.
        invitations: !isSeedScript,
      }),
      // Access Plugin: Unified RBAC and project visibility (must be LAST to process plugin-created collections)
      accessPlugin({
        enabled: true,
        bypassPermissions,
      }),
    ],
    upload: {
      // Per-chunk stall watchdog, NOT total upload time. Payload's own 60s default
      // is exceeded by a large audio upload on an unstable connection, rejecting
      // unhandled as "Upload timeout" (SAHAJCLOUD-40); 5 min gives slack. Nothing
      // in the Railway/Cloudflare hops imposes it. See plans/...luminous-dusk.md.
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

export default payloadConfig()
