import { fixupConfigRules } from '@eslint/compat'
import { defineConfig, globalIgnores } from 'eslint/config'
import coreWebVitals from 'eslint-config-next/core-web-vitals'
import typescript from 'eslint-config-next/typescript'
import unusedImports from 'eslint-plugin-unused-imports'

// `z.toJSONSchema` drops a refinement silently, so one inside a `jsonField`
// schema never runs on a save; Zod's parser spells most predicates anyway.
// ⚠ The report lands on the METHOD: a `CallExpression` starts at the head of
// its chain, so one disable there would cover every `.refine` below it.
const NO_ZOD_REFINE = {
  selector:
    'CallExpression > MemberExpression.callee > Identifier.property[name=/^(refine|superRefine)$/]',
  // shortcut: only review enforces the reason after `--`; wire
  // `eslint-comments/require-description` once a bare disable lands.
  message:
    'Try a built-in Zod check first: .regex(), .min(), z.email(), z.url(), z.iso.date(). Keep .refine only behind an eslint-disable-next-line saying why none fits.',
}

// Read only directly on `.string()`: `.trim().email()` has no top-level form
// that trims first.
const NO_ZOD_STRING_FORMAT = {
  selector:
    'CallExpression > MemberExpression.callee[object.type="CallExpression"][object.callee.property.name="string"] > Identifier.property[name=/^(base64|base64url|cuid|cuid2|e164|email|emoji|guid|ipv4|ipv6|jwt|nanoid|ulid|url|uuid|date|datetime|duration|time)$/]',
  message:
    'Zod 4 deprecates a format method on z.string(): write the top-level parser — z.email(), z.url(), z.uuid(), z.iso.date().',
}

const ZOD = [NO_ZOD_REFINE, NO_ZOD_STRING_FORMAT]

// `ObjectExpression >` leaves a destructured `({ jsonSchema }) =>` alone: that
// is Payload's `typescript.schema` hook reading one, not a column declaring one.
const NO_JSON_SCHEMA_LITERAL = {
  selector: 'ObjectExpression > Property[key.name="jsonSchema"]',
  message:
    'Declare a JSON column with jsonField (@/fields/jsonField): it derives the uri, $id and title a hand-built jsonSchema has to repeat (src/collections/AGENTS.md).',
}

// ⚠ Only a literal `draft: true` opts out. `updateByID` reads the `latest: true` version
// whatever `draft` says, so `draft: false` would be the same bug with a lint rule blessing it.
const NO_EVENT_UPDATE_BY_ID = {
  selector:
    "CallExpression[callee.property.name='update'] > ObjectExpression:has(> Property[key.name='collection'][value.value='events']):has(> Property[key.name='id']):not(:has(> Property[key.name='draft'][value.raw='true']))",
  message:
    'Updating an event by id writes its pending draft into the live row (#1390). Bookkeeping goes through updateEventWithoutPublishing (@/lib/events/); a draft save says `draft: true`.',
}

// Every block over shipped code carries these, since flat config replaces a rule's options.
const SHIPPED_SYNTAX = [...ZOD, NO_EVENT_UPDATE_BY_ID]

const NO_TIMEZONE_OFFSET = {
  property: 'getTimezoneOffset',
  message:
    'Offset arithmetic on a Date reads the server zone. Use Temporal (@js-temporal/polyfill) with the event timezone (docs/stack.md).',
}

// ⚠ The owners are the files that CANNOT read serverEnv, not the ones that have
// not been moved yet: a browser read, which Next substitutes only as a literal
// member expression (#760); a value the platform injects, which is declared in
// no schema; and a module that runs before the parse is safe to depend on.
const NO_PROCESS_ENV = {
  object: 'process',
  property: 'env',
  message:
    'A server value is serverEnv from @/lib/env (docs/stack.md). A platform value is @/lib/env/deploymentEnvironment. A browser value stays a literal process.env.NEXT_PUBLIC_X, in a file listed as an owner here (src/AGENTS.md).',
}

const NO_INTL_DATE_FORMAT = {
  object: 'Intl',
  property: 'DateTimeFormat',
  message:
    'A date or time shown to a person comes from @/lib/datetime, which holds the house en-GB date and en-US clock (docs/stack.md).',
}

// ⚠ All three spellings, because a ban on one is a ban on the way it is
// usually written and not on the thing. No file is refused this ban's owners
// on a spelling it does not use, so they share one list.
const LOCALE_FORMAT_METHODS = [
  // ⚠ A method name carries no receiver, so this one lands on `Number` and
  // `Array` as well as `Date`.
  {
    property: 'toLocaleString',
    message:
      'A date or time shown to a person comes from @/lib/datetime (docs/stack.md). This ban names the method on any receiver: a number is Intl.NumberFormat, a list Intl.ListFormat.',
  },
  { property: 'toLocaleDateString', message: NO_INTL_DATE_FORMAT.message },
  { property: 'toLocaleTimeString', message: NO_INTL_DATE_FORMAT.message },
]

// The admin panel reads and writes its own REST API, so the ban is scoped to
// that folder rather than carried in OWNED, which applies to all of `src/`.
const NO_ADMIN_FETCH = {
  name: 'fetch',
  message:
    'An admin component reads and writes through payloadFetcher, sendJson or postAndReload (@/components/admin/helpers/payloadApi): they carry the admin cookie, the refusal message and the network-failure case (docs/rules/admin-ui.md).',
}

// One owner per package: shipped code imports the owner, never what it wraps
// (`docs/stack.md` lists the jobs). An owner is a file or a `dir/**`; with none
// the package is refused everywhere. `name` matches a specifier exactly, where a
// `group` would also match `@/fields/slugify`. Specs, seeds and scripts are out.
const OWNED = [
  {
    rule: 'imports',
    entry: {
      name: 'jose',
      message:
        'Sign and verify with signToken and verifyToken from @/lib/utilities/signedToken (docs/stack.md).',
    },
    owners: [
      'src/lib/utilities/signedToken.ts',
      'src/lib/livePreview/token.ts',
      'src/plugins/login/token.ts',
    ],
  },
  {
    rule: 'imports',
    entry: {
      name: '@vvo/tzdb',
      message: 'Timezones come from @/lib/timezones (docs/stack.md).',
    },
    owners: ['src/lib/timezones/index.ts'],
  },
  {
    rule: 'imports',
    entry: {
      group: ['country-region-data', 'country-region-data/*'],
      message: 'Countries and their regions come from @/lib/geography (docs/stack.md).',
    },
    owners: ['src/lib/geography/index.ts'],
  },
  {
    rule: 'imports',
    entry: {
      name: 'music-metadata',
      message:
        'Read a duration with extractAudioDuration from @/lib/audio/duration (docs/stack.md).',
    },
    owners: ['src/lib/audio/duration.ts'],
  },
  {
    rule: 'imports',
    entry: {
      name: 'sharp',
      message:
        'sharp draws the email icon PNG in src/plugins/email/iconPng.ts, and nothing else. An uploaded image is sized by a Cloudflare Images variant (docs/rules/storage.md).',
    },
    owners: ['src/plugins/email/iconPng.ts'],
  },
  {
    rule: 'imports',
    entry: {
      group: ['@aws-sdk/*'],
      message: 'Object storage goes through src/plugins/storage (docs/stack.md).',
    },
    owners: ['src/plugins/storage/**'],
  },
  {
    rule: 'imports',
    entry: {
      name: 'slugify',
      message:
        'This package spells an ASCII storage key only. A document slug or an anchor is slugify from @/fields/slugify (docs/stack.md).',
    },
    owners: ['src/plugins/storage/filenameUtils.ts'],
  },
  {
    rule: 'imports',
    entry: {
      name: 'rrule',
      message:
        'rrule 2.8.1 applies the timezone offset twice (jkbrzt/rrule#355), so its results depend on the server zone. Use rrule-temporal (docs/stack.md).',
    },
    owners: [],
  },
  {
    rule: 'imports',
    entry: {
      name: '@sentry/react',
      message:
        'Import Sentry from @sentry/nextjs. It pins its own @sentry/react, and Sentry keys its client by SDK version, so a capture through a second copy is dropped without error.',
    },
    owners: [],
  },
  {
    rule: 'imports',
    entry: {
      group: ['@/jobs/*/*'],
      message:
        "A job's supporting code stays inside its folder. Code two owners need moves to src/lib (src/AGENTS.md).",
    },
    owners: ['src/jobs/**'],
  },
  {
    rule: 'properties',
    entry: NO_PROCESS_ENV,
    owners: [
      // The schema, the platform reads, and the client schema beside them.
      'src/lib/env/**',
      // Edge-bundled: a zod parse cannot be pulled in here.
      'src/middleware.ts',
      // Each runs before the server parse is safe to depend on.
      'src/instrumentation.ts',
      'src/sentry.server.config.ts',
      'src/payload.config.ts',
      'src/fixture/gate.ts',
      // Browser reads, which Next substitutes only as a literal (#760).
      'src/instrumentation-client.ts',
      'src/lib/contact/index.ts',
      'src/lib/logger/clientLogger.ts',
      'src/components/admin/AddressSearchField/AddressSearchField.tsx',
      // Reads the same browser key as the picker above, so neither spelling
      // can drift from the other.
      'src/lib/mapbox/geocoder.ts',
      // Module-level constants: a serverEnv read here would parse the whole
      // server environment at import, in every consumer and every unit spec.
      'src/plugins/email/senders.ts',
      // Writes process.env; it is what loads .env in the first place.
      'src/lib/utilities/loadEnvFiles.ts',
      // Late-bound per read, which is what lets a spec stub the base.
      'src/collections/Pages/Pages.ts',
      // DEBUG_IMPORT, an ad-hoc tracing flag declared in no schema.
      'src/app/(payload)/api/seed/**',
    ],
  },
  {
    rule: 'properties',
    entry: NO_INTL_DATE_FORMAT,
    owners: [
      'src/lib/datetime/**',
      // Per-recipient locale and the event's own zone, which @/lib/datetime
      // deliberately does not take.
      'src/lib/notifications/registrationDetails.ts',
      // Weekday NAMES per locale code: locale data, not a date shown.
      'src/lib/locales/index.ts',
    ],
  },
  ...LOCALE_FORMAT_METHODS.map((entry) => ({
    rule: 'properties',
    entry,
    owners: [
      'src/lib/datetime/**',
      // A distance in kilometres, not a date.
      'src/plugins/eventImport/locate.ts',
      // A Temporal.PlainDate. It refuses anything that is not an ISO date,
      // which is what makes a bad CSV cell echo rather than quietly parse as
      // some other day — `new Date` reads `12/11/2026` and @/lib/datetime
      // would too.
      'src/components/admin/EventImport/scheduleSummary.ts',
    ],
  })),
]

// Gmail strips an inline `<svg>` and Outlook cannot draw one.
const NO_SVG_ICONS_IN_EMAIL = {
  group: ['lucide-react', '@payloadcms/ui', '@payloadcms/ui/*'],
  message:
    'An email shows an emoji or a hosted PNG through <Img>, never an SVG icon component (docs/rules/email.md).',
}

// Kept alike by hand in SahajAtlasWeb, WeMeditateWeb and SahajCloud: change all three.
const owns = (owner, file) =>
  owner === file || (owner.endsWith('/**') && file?.startsWith(owner.slice(0, -2)))

// ⚠ Flat config REPLACES a rule's options per block, so every block restates each ban on its
// files: `base`, then the `OWNED` rows `file` does not own. A severity with no options KEEPS
// the earlier block's, hence `off` for an empty list.
// ⚠ `no-restricted-imports` does not see `import()`.
const ownedRules = (file, base = {}) => {
  const live = (rule) => [
    ...(base[rule] ?? []),
    ...OWNED.filter((o) => o.rule === rule && !o.owners.some((glob) => owns(glob, file))).map(
      ({ entry }) => entry,
    ),
  ]
  const list = (entries) => (entries.length ? ['error', ...entries] : 'off')
  const imports = live('imports')
  const split = { paths: imports.filter((e) => e.name), patterns: imports.filter((e) => e.group) }

  return {
    'no-restricted-imports': list(imports.length ? [split] : []),
    'no-restricted-globals': list(live('globals')),
    'no-restricted-properties': list(live('properties')),
  }
}

// The global block's property ban is restated, or `off` here would drop it.
const shipped = (file, ...imports) =>
  ownedRules(file, { imports, properties: [NO_TIMEZONE_OFFSET] })

// A directory's block comes before a file's, so a file inside an owning
// directory keeps both.
const OWNER_BLOCKS = [...new Set(OWNED.flatMap(({ owners }) => owners))]
  .sort((a, b) => b.endsWith('/**') - a.endsWith('/**'))
  .map((owner) => ({ files: [owner], rules: shipped(owner) }))

export default defineConfig([
  // ⚠ eslint-plugin-import 2.32 calls `sourceCode.getTokenOrCommentAfter`, which ESLint
  // 10 removed, so `import/order` crashes on its first report until `fixupConfigRules`
  // restores it. Drop that once import, react and jsx-a11y all declare ESLint 10.
  // These configs register `import` and `react-hooks`, so no block below may do it again.
  ...fixupConfigRules([...coreWebVitals, ...typescript]),

  // Global rules
  {
    plugins: {
      'unused-imports': unusedImports,
    },
    rules: {
      // Console warnings (good for production code)
      'no-console': 'warn',

      // ⚠ Flat config replaces a rule's options per block: a later block listing
      // either rule must carry these entries too.
      'no-restricted-syntax': ['error', ...ZOD],
      'no-restricted-properties': ['error', NO_TIMEZONE_OFFSET],

      // TypeScript rules
      '@typescript-eslint/ban-ts-comment': 'warn',
      '@typescript-eslint/no-empty-object-type': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          vars: 'all',
          args: 'after-used',
          ignoreRestSiblings: false,
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^(_|ignore)',
        },
      ],

      // Unused imports auto-removal
      'unused-imports/no-unused-imports': 'warn',

      // `eslint-config-next` enables six jsx-a11y rules, but not the two that catch
      // a control built out of a `<div onClick>` — the shape that left a meditation's
      // frames mouse-only (#1221). A row whose click is a mouse convenience beside a
      // real control disables these by name, naming the control it defers to.
      'jsx-a11y/click-events-have-key-events': 'error',
      'jsx-a11y/no-static-element-interactions': 'error',

      // Import ordering with alphabetization
      'import/order': [
        'warn',
        {
          groups: [
            'type',
            'builtin',
            'external',
            'internal',
            ['parent', 'sibling'],
            'index',
            'object',
          ],
          pathGroups: [
            {
              pattern: '@/**',
              group: 'internal',
              position: 'before',
            },
          ],
          'newlines-between': 'always',
          alphabetize: {
            order: 'asc',
            caseInsensitive: true,
          },
        },
      ],
    },
  },

  // Shipped code: one owner per package, and one way to declare a JSON column.
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      ...shipped(),
      'no-restricted-syntax': ['error', ...SHIPPED_SYNTAX, NO_JSON_SCHEMA_LITERAL],
    },
  },
  ...OWNER_BLOCKS,
  {
    files: ['src/emails/**/*.{ts,tsx}'],
    rules: shipped(undefined, NO_SVG_ICONS_IN_EMAIL),
  },
  {
    files: ['src/fields/jsonField.ts'],
    rules: { 'no-restricted-syntax': ['error', ...SHIPPED_SYNTAX] },
  },

  // Admin component overrides (Payload CMS admin UI)
  {
    files: ['src/components/admin/**/*.{ts,tsx}', 'src/app/(payload)/**/*.{ts,tsx}'],
    rules: {
      // Allow <img> tags in admin components (Payload CMS UI, not public pages)
      '@next/next/no-img-element': 'off',
    },
  },

  // ⚠ Restates `no-restricted-globals` and nothing else. The whole of
  // `shipped()` here would land AFTER `OWNER_BLOCKS` and cancel the ownership
  // of any admin file owning another ban — `EventImport/scheduleSummary.ts`
  // and `AddressSearchField` both do.
  {
    files: ['src/components/admin/**/*.{ts,tsx}'],
    ignores: ['src/components/admin/helpers/payloadApi.ts'],
    // ⚠ So a `globals` row in `OWNED` reaches every file but these;
    // `tests/unit/eslint-config.spec.ts` fails the day one is added.
    rules: { 'no-restricted-globals': ['error', NO_ADMIN_FETCH] },
  },

  // ⚠ A row here is an owner exactly as `OWNED` means it: the list may shrink,
  // and nothing joins it without a reason of its own. A block rather than an
  // `OWNED` row because `no-console` bans a global's METHODS, a shape no other
  // ban needs.
  {
    files: [
      // The loggers themselves.
      'src/lib/logger/**/*.ts',
      // Environment validation failed, so nothing downstream exists yet.
      'src/lib/env/server.ts',
      // A boot diagnostic, before any logger exists.
      'src/plugins/email/smtp.ts',
      // Runs as the browser bundle loads, before Sentry is initialized.
      'src/instrumentation-client.ts',
      // Its branch IS "Sentry is not listening", and `clientLogger.error`
      // always captures — so the error path must stay free of that call.
      'src/components/ErrorBoundary.tsx',
      // Each catch is around the `getPayload()` that would supply the logger.
      'src/app/(payload)/api/health/route.ts',
      'src/app/(payload)/api/openapi.json/route.ts',
      'src/app/(payload)/api/seed/**',
    ],
    rules: { 'no-console': 'off' },
  },

  // ⚠ Its own block rather than a second glob on the `src/**` one: that block also carries
  // `shipped()`, and OWNED's bans deliberately stop short of scripts. `no-restricted-syntax`
  // is restated whole, since flat config replaces a rule's options.
  {
    files: ['scripts/**/*.{ts,mjs,cjs}'],
    rules: {
      // A script is a CLI: printing is its output.
      'no-console': 'off',
      'no-restricted-syntax': ['error', ...SHIPPED_SYNTAX],
    },
  },

  // Seeds: turn off rules for external data scripts. They run only in
  // development, never in production.
  {
    files: ['seeds/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      'no-console': 'off',
    },
  },

  // Tests: allow console calls and `any`. These support debugging and never
  // run in production.
  {
    files: ['tests/**/*.{ts,tsx}'],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      'no-restricted-properties': [
        'error',
        NO_TIMEZONE_OFFSET,
        {
          object: 'payload',
          property: 'login',
          message:
            'A manager has no password, so this answers Forbidden. Authenticate a suite with createSession from @/plugins/login (tests/AGENTS.md).',
        },
      ],
    },
  },

  // React hooks: turn off two rules. Older code uses patterns that Next.js
  // 16's stricter rules now flag as noise.
  {
    rules: {
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/refs': 'off',
    },
  },

  globalIgnores([
    '.next/',
    '.wrangler/',
    '.open-next/',
    '.claude/',
    'node_modules/',
    'dist/',
    'build/',
    'coverage/',
    'src/migrations/',
    // ⚠ Only this file: eslint-config-next registers no plugin for a `.cjs`, so linting
    // one fails the whole run with an unresolved `jsx-a11y`.
    'scripts/postinstall.cjs',
    // Auto-generated files
    'src/payload-types.ts',
    'src/payload-generated-schema.ts',
    'src/app/(payload)/admin/importMap.js',
    'src/app/(payload)/api/graphql-playground/route.ts',
    'src/app/(payload)/layout.tsx',
    'src/app/(payload)/admin/\\[\\[...segments\\]\\]/not-found.tsx',
    'src/app/(payload)/admin/\\[\\[...segments\\]\\]/page.tsx',
    'src/app/(payload)/api/\\[...slug\\]/route.ts',
    'src/app/(payload)/api/graphql/route.ts',
    'worker-configuration.d.ts',
  ]),
])
