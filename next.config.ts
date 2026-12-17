import type { NextConfig } from 'next'

import { withPayload } from '@payloadcms/next/withPayload'
import { withSentryConfig } from '@sentry/nextjs/config'

import { PUBLIC_ATLAS_ORIGIN } from './src/lib/atlas/publicUrl'
import { deploymentEnvironment, railwayEnvironmentName } from './src/lib/env/deploymentEnvironment'
import { previewHostname, previewNumberFromEnvironmentName } from './src/lib/preview/proxy'

/**
 * ⚠ **Every Server Action on a preview needs this.** Next sees Railway's own host
 * as `x-forwarded-host` against the preview `Origin` and aborts the action as
 * cross-site — a 500 on every admin save. Only this PR's host: a production build
 * listing one would let unmerged code post as a production user.
 */
const previewNumber = previewNumberFromEnvironmentName(railwayEnvironmentName())
const previewHost = previewNumber ? previewHostname(previewNumber) : null

const nextConfig: NextConfig = {
  // Development only. Strict mode re-runs the effects of a document drawer each
  // time it reappears, which Payload's drawer does not survive: typed text resets,
  // or its code editor crashes the admin (payloadcms/payload#19671). Drop this
  // once a Payload release fixes both.
  reactStrictMode: false,
  // `.next/standalone` holds only traced files, so `scripts/standalone-postbuild.mjs`
  // copies `.next/static` and `public/` beside `server.js` — Next does not.
  // `prodMigrations` and the admin `importMap.js` are static imports, so they
  // trace in and still run at boot. #471
  output: 'standalone',
  // ⚠ One `experimental` key only. A second literal silently replaces this
  // one, and both flags below fail open — an unset cap truncates at 10 MB, an
  // unset Turbopack flag restores the corrupt store.
  experimental: {
    // ⚠ Keep STRICTLY above `upload.requestSizeLimit` in `src/payload.config.ts`.
    // `src/middleware.ts` buffers every body to this cap (#938), so at an equal limit it truncates
    // first, Payload's 413 is unreachable and the upload 500s mid-form (#938, #939;
    // tests/unit/next-config-body-limit.spec.ts). Keep the headroom small: pre-auth memory, twice.
    proxyClientMaxBodySize: 53477376, // 51MB, in bytes — upload.requestSizeLimit + 1MB
    // Railpack restores `.next/cache`, so a store corrupted there panics
    // every later build. Dev's store is elsewhere. #932
    turbopackFileSystemCacheForBuild: false,
    // Read at build time, which Railway runs per environment — see
    // `previewHost` above.
    ...(previewHost ? { serverActions: { allowedOrigins: [previewHost] } } : {}),
  },
  // Next would trace `media/` and `seeds/` into `.next/standalone` and grow a local
  // build to many GB. Production reads uploads from R2 and runs neither seeds nor
  // tests. `.railwayignore` filters uploads, not the trace, so it does not cover
  // this. #471
  outputFileTracingExcludes: {
    '*': [
      'media/**/*',
      'seeds/**/*',
      'tests/**/*',
      'playwright-report/**/*',
      'test-results/**/*',
      'coverage/**/*',
    ],
  },
  // Read off disk, so nothing bundles them: the fixture's uploads at boot
  // (`src/fixture/load.ts`) and the region outlines
  // (`src/collections/Regions/shapeOf.ts`). `'/*'` is Next's all-routes key,
  // matched with picomatch's `contains`, so `/admin/[[...segments]]` matches too.
  outputFileTracingIncludes: {
    '/*': ['src/fixture/files/**/*', 'src/collections/Regions/shapes/**/*'],
  },
  // ⚠ This policy reaches every document served here, `GET /api/atlas/challenge`
  // included, which frames Cloudflare's Turnstile. A route cannot override it:
  // Next drops a route's own `Content-Security-Policy` once config has set one
  // (`next/dist/server/send-response.js`).
  async headers() {
    // ⚠ Railway exposes its service variables to the build, so a deploy reads the
    // real origins; the fallbacks are what a local or CI build uses, and must equal
    // the production values in `.env.example`. A wrong one is invisible — the build
    // passes and the panel is blank. `tests/unit/csp-frame-src.spec.ts` pins them.
    const frameSources = new Set([
      "'self'",
      'https://app.usefathom.com',
      'https://challenges.cloudflare.com',
      // The live-preview origin — see `weMeditatePreviewUrl` in `src/lib/env/server.ts`.
      process.env.WEMEDITATE_PREVIEW_URL ||
        process.env.WEMEDITATE_WEB_URL ||
        'https://wemeditate.com',
      // The atlas live preview renders, when it is not the live one.
      ...(process.env.SAHAJATLAS_URL ? [process.env.SAHAJATLAS_URL] : []),
      // The live atlas, which the admin's Public Map frames in every environment
      // (`src/lib/atlas/publicUrl.ts`).
      PUBLIC_ATLAS_ORIGIN,
    ])

    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: `frame-src ${[...frameSources].join(' ')};`,
          },
        ],
      },
      {
        // The sign-in view (`src/components/admin/SignIn`) is where every
        // emailed link lands, with its credential in the query string — so no
        // onward request may carry that URL along as a `Referer`.
        source: '/admin/login',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ]
  },
  images: {
    remotePatterns: [
      // `as const`, because a spread's inner array literal takes no contextual
      // type from `remotePatterns` — so the scheme would widen to `string`
      // and match neither `'http'` nor `'https'`.
      ...(process.env.CLOUDFLARE_R2_DELIVERY_URL
        ? [
            {
              protocol: 'https' as const,
              hostname: new URL(process.env.CLOUDFLARE_R2_DELIVERY_URL).hostname,
            },
          ]
        : []),
      {
        protocol: 'https',
        hostname: '**.cloudflarestream.com', // For Stream thumbnails (issue #70)
      },
      {
        protocol: 'https',
        hostname: 'img.shields.io', // For status badges (issue #100)
      },
    ],
    // Next.js runs image optimization on the Node server, using sharp.
    // Cloudflare caches the optimized output at the edge.
  },
  // The browser bundle reads no environment at runtime, so Next inlines each key
  // here at build time — `docs/environment.md` → NEXT_PUBLIC_DEPLOYMENT_ENVIRONMENT.
  // Without the inline a correct helper still reads `undefined` in the browser, so
  // `tests/unit/client-deployment-environment.spec.ts` imports this file (#737).
  env: {
    NEXT_PUBLIC_DEPLOYMENT_ENVIRONMENT: deploymentEnvironment(),
  },
  serverExternalPackages: ['payload', 'jose'],
}

const configWithPayload = withPayload(nextConfig, { devBundleServerPackages: false })

// ⚠ A Railway build sets no CI, so `silent: !process.env.CI` alone also hid the
// skipped-upload notice on the one build whose source maps ship. #877 untracked
// the token, leaving the dashboard its only source, so a missing one has to reach
// the deploy log.
const onRailway = Boolean(railwayEnvironmentName())

export default withSentryConfig(configWithPayload, {
  silent: !process.env.CI && !onRailway,
})
