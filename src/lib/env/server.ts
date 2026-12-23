/**
 * Server environment variables, validated with Zod: the client environment
 * extended with server-only variables, such as secrets and API keys.
 *
 * Import this file only from server-side code. Browser code reads a
 * `NEXT_PUBLIC_*` value as a literal `process.env.<KEY>` member expression
 * instead — the only form Next substitutes (#760).
 */
import { z } from 'zod'

import { ClientEnvSchema } from './client'

/**
 * Server-side environment variables schema. The client never sees these:
 * secrets, API keys, database connection strings, internal service URLs. Every
 * client environment variable is included here too.
 */
const ServerEnvSchema = ClientEnvSchema.extend({
  // --- REQUIRED - Core Application ---

  /**
   * PayloadCMS encryption secret.
   * Must be at least 32 characters long, to match AES-256 key strength.
   */
  PAYLOAD_SECRET: z.string().min(32, 'PAYLOAD_SECRET must be at least 32 characters'),

  /**
   * Postgres connection string (Railway Postgres).
   * The Payload Postgres adapter in `src/payload.config.ts` uses this value.
   * Example: `postgresql://user:password@host:5432/dbname`
   */
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required (Postgres connection string)'),

  /**
   * Max size of the Postgres connection pool (node-postgres `pool.max`), read by the
   * adapter in `src/payload.config.ts`. Set it to the Railway Postgres connection limit
   * divided across the running instances (pool-sizing notes: `docs/architecture.md`).
   * Prod, 2026-07: 97 usable connections, 1 replica — 20 leaves ample headroom.
   * @default 20
   */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(20),

  /**
   * Turn on Drizzle query logging (SQL and parameters, to the console) to capture the
   * query trail behind a slow admin operation in dev or staging. Any truthy string
   * (`true` or `1`) turns it on; production always disables it. Pair it with Railway
   * Postgres `log_min_duration_statement` for server-side timings (`docs/architecture.md`).
   * @default false
   */
  DB_QUERY_LOGGING: z
    .string()
    .optional()
    .transform((value) => value === 'true' || value === '1'),

  /**
   * Run the nightly `ExpireEvents` sweep, or pause it (`src/jobs/ExpireEvents`).
   * Defaults to on. Case-insensitive, unlike `DB_QUERY_LOGGING` above: this one is an
   * emergency pause, and `FALSE` reading as "run" would send the mail the operator
   * meant to stop.
   * @default true
   */
  EVENT_VERIFICATION_ENABLED: z
    .string()
    .optional()
    .transform((value) => {
      const flag = value?.trim().toLowerCase()
      return flag !== 'false' && flag !== '0'
    }),

  /**
   * Nirmala Vidya API key. Fetches lecture metadata from Vimeo.
   * Optional at startup. The app validates it at the point of use, when it
   * creates or refreshes lectures.
   */
  NIRMALA_VIDYA_API_KEY: z
    .string()
    .min(20, 'NIRMALA_VIDYA_API_KEY must be at least 20 characters')
    .optional(),

  /**
   * Cloudflare Turnstile secret key, verifying the captcha token on public collection writes
   * (`src/lib/turnstile/verifyTurnstile.ts`). Required in production, but validated at the
   * point of use, so a missing key cannot take down the app or a per-PR Railway preview — the
   * verifier fails closed with a 500. Dev test key: `1x0000000000000000000000000000000AA`.
   */
  TURNSTILE_SECRET_KEY: z.string().min(1).optional(),

  /**
   * Cloudflare Turnstile site key — the public half of the pair above, baked into the challenge
   * page the Atlas widget frames (`GET /api/atlas/challenge`). Both halves live here, so a
   * mismatched pair is one service's misconfiguration rather than two repos'. Required in
   * production; unset, the challenge page refuses with a 503. Dev key: `1x00000000000000000000AA`.
   */
  TURNSTILE_SITE_KEY: z.string().min(1).optional(),

  /**
   * Lemonfox speech-to-text API key, for meditation transcripts
   * (`src/jobs/TranscribeRecording/`). Optional, and an empty value counts as unset.
   * Without it, transcription is unavailable: a request writes a failed row saying so,
   * and nothing stands in for a real transcript (#897).
   */
  LEMONFOX_API_KEY: z
    .string()
    .optional()
    .transform((value) => value?.trim() || undefined),

  // --- OPTIONAL: Cloudflare media services (Images, Stream), and R2 over S3 ---
  //
  // Images and Stream stay on Cloudflare, over plain HTTPS APIs; R2 goes through the
  // S3-compatible API (`src/plugins/storage`). Unset credentials mean local-file
  // storage in development.

  /**
   * Cloudflare account ID.
   * The Images and Stream HTTPS APIs use this, and it derives the R2 S3
   * endpoint (`https://<accountId>.r2.cloudflarestorage.com`). Optional in
   * development.
   */
  CLOUDFLARE_ACCOUNT_ID: z.string().optional(),

  /**
   * Cloudflare API key (one account-owned token, for Images, Stream, Browser
   * Rendering and edge-cache purge; scopes in `docs/environment.md`). Required
   * in production, for the Cloudflare media services. Optional in development.
   */
  CLOUDFLARE_API_KEY: z.string().min(20).optional(),

  /**
   * Cloudflare zone ID for the site's zone. With `CLOUDFLARE_API_KEY`, it turns on
   * edge-cache purge-on-write in production (`src/plugins/cache`). Unset, purging is off
   * and the app relies on the Cache Rule's TTL instead; in production the weekly
   * `checkCachePurge` job reports it.
   */
  CLOUDFLARE_ZONE_ID: z.string().optional(),

  /**
   * Cloudflare Images delivery URL.
   * Format: https://imagedelivery.net/<hash>
   */
  CLOUDFLARE_IMAGES_DELIVERY_URL: z.url().optional(),

  /**
   * Cloudflare Stream delivery URL.
   * Format: https://customer-<code>.cloudflarestream.com
   */
  CLOUDFLARE_STREAM_DELIVERY_URL: z.url().optional(),

  /**
   * R2 public delivery URL (a custom domain or CDN in front of the R2 bucket).
   * The S3 migration did not change delivery domains, for example
   * https://assets.sydevelopers.com.
   */
  CLOUDFLARE_R2_DELIVERY_URL: z.url().optional(),

  /**
   * R2 bucket name (the S3 bucket the app reads and writes).
   * Required in production for R2-backed collections. Optional in development.
   */
  R2_BUCKET: z.string().optional(),

  /**
   * R2 S3 API access key ID, from an R2 API token with object read and write access.
   * Required in production for R2 uploads. Optional in development.
   */
  R2_ACCESS_KEY_ID: z.string().optional(),

  /**
   * R2 S3 API secret access key. Pairs with R2_ACCESS_KEY_ID.
   * Required in production for R2 uploads. Optional in development.
   */
  R2_SECRET_ACCESS_KEY: z.string().optional(),

  /**
   * Optional override for the R2 S3 endpoint, which otherwise derives from the account:
   * `https://<CLOUDFLARE_ACCOUNT_ID>.r2.cloudflarestorage.com`. Set it where the bucket
   * lives in a jurisdiction, for example `<ID>.eu.r2.cloudflarestorage.com` — the S3 API
   * needs the exact endpoint, which the native R2 binding hid.
   */
  R2_S3_ENDPOINT: z.url().optional(),

  /**
   * Cloudflare Stream webhook signing secret, returned by
   * `PUT /accounts/{id}/stream/webhook` and used to verify HMAC-SHA256 signatures on
   * inbound webhooks. Production only: dev deployments do not subscribe to the
   * account-scoped Stream webhook.
   */
  CLOUDFLARE_STREAM_WEBHOOK_SECRET: z.string().min(32).optional(),

  // --- OPTIONAL: Email Services ---

  /**
   * Resend API key for transactional email.
   * Production only. When unset in production, the app logs the mail and drops it.
   */
  RESEND_API_KEY: z.string().min(20).optional(),

  /**
   * Signing secret of the Resend webhook (`whsec_…`), from the webhook's page in
   * Resend. Verifies `POST /api/webhooks/resend`, which records bounced
   * addresses. Production only: nothing else subscribes.
   */
  RESEND_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional(),

  /**
   * SMTP endpoint for captured mail that Mailpit does not deliver, for local dev and
   * Railway PR previews — neither must ever deliver real mail. Set outside production it
   * overrides every other adapter choice; unset, email is off and the app logs a warning
   * rather than silently sending mail somewhere. Shape: smtp://user:pass@host:port
   */
  SMTP_URL: z.url().optional(),

  /**
   * Envelope `From` for registrant-facing mail, read via `USER_EMAIL_FROM`
   * (`@/plugins/email`). Its domain must be verified in Resend, which drops a
   * send from anything else. Defaults to `admin@wemeditate.com`.
   */
  USER_EMAIL_FROM: z.email().optional(),

  /**
   * Envelope `From` for manager-facing and Payload auth mail, read via
   * `MANAGER_EMAIL_FROM` (`@/plugins/email`). Same verification requirement as
   * `USER_EMAIL_FROM`. Defaults to `contact@sydevelopers.com`.
   */
  MANAGER_EMAIL_FROM: z.email().optional(),

  // --- Application urls ---

  /**
   * Sahaj Cloud server URL.
   * If not set, the app derives it from PORT (http://localhost:{PORT}).
   */
  SAHAJCLOUD_URL: z.url().optional(),

  /**
   * We Meditate's public origin: the Atlas canonical fallback and every public
   * page URL. Live preview reads {@link weMeditatePreviewUrl} instead.
   */
  WEMEDITATE_WEB_URL: z.url(),

  /**
   * Where the We Meditate Web app runs for live preview, when that is not
   * `WEMEDITATE_WEB_URL`. Unset, live preview uses `WEMEDITATE_WEB_URL`.
   *
   * shortcut: a second We Meditate origin while the new app is not yet served
   * at `WEMEDITATE_WEB_URL`; delete it once it is, and nothing else changes.
   */
  WEMEDITATE_PREVIEW_URL: z.url().optional(),

  /**
   * Path where the Atlas widget mounts on the We Meditate web frontend, and the canonical
   * fallback for a region no client owns: with no canonical-enabled client anywhere in a
   * region's ancestry, its `webUrl` resolves to
   * `WEMEDITATE_WEB_URL + WEMEDITATE_ATLAS_BASE_PATH + webPath`. `''` mounts it at the root.
   */
  WEMEDITATE_ATLAS_BASE_PATH: z
    .string()
    .regex(/^(\/[^/?#\s]+)*$/, 'Must be empty or a slash-prefixed path with no query or fragment')
    .optional()
    .default('/map'),

  /**
   * Ed25519 private key signing live-preview tokens: base64 of a private JWK, whose public `x`
   * sits beside the private `d`, so one variable also yields the VERIFY key — two would drift
   * into what looks exactly like a forged token. Mint it with `pnpm generate:preview-keypair`;
   * consumers commit the public half, no secret. Optional: unset, live preview is off, not broken.
   */
  LIVE_PREVIEW_SIGNING_KEY: z.string().optional(),

  /** Sahaj Atlas frontend URL, for live preview. */
  SAHAJATLAS_URL: z.url(),

  /**
   * SYCenters API credentials (`app` and `accessToken` headers), issued by info@sycenters.org.
   * Optional: unset, a `syncSyCenters` run fails — an alert in production, an expected answer
   * anywhere else.
   */
  SYCENTERS_APP_ID: z.string().min(1).optional(),
  SYCENTERS_ACCESS_TOKEN: z.string().min(1).optional(),

  /**
   * API documentation password (HTTP Basic Auth).
   * When set, it password-protects the /api/docs endpoint.
   * The app accepts any username, and checks only the password.
   * Optional. The docs are public when this is not set.
   */
  DOCS_PASSWORD: z.string().min(8, 'DOCS_PASSWORD must be at least 8 characters').optional(),

  /**
   * Server port number.
   * @default 3000
   */
  PORT: z.coerce.number().int().min(1).max(65535).optional().default(3000),

  // --- OBSERVABILITY - Sentry performance tracing ---

  /**
   * Sentry performance-tracing sample rate (0 to 1), read by
   * `src/sentry.server.config.ts`. A low non-zero rate, for example 0.1, keeps a
   * representative sample of admin transactions and their DB spans — bulk edits and the
   * `/api/{collection}` reads the list and edit views fire — at little overhead.
   * @default 0.1
   */
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),

  // ============================================
  // FRAMEWORK - Node.js/Next.js Environment
  // ============================================

  /**
   * Node.js environment mode.
   * Next.js and Node.js set this automatically. It is included here for type safety.
   */
  NODE_ENV: z.enum(['development', 'production', 'test']).optional(),
})

export type ServerEnv = z.infer<typeof ServerEnvSchema>

let cachedServerEnv: ServerEnv | null = null

/**
 * Parse server-side environment variables once, and cache the result.
 *
 * A Payload collection or config module can end up in the admin client bundle.
 * Validation stays lazy so that evaluating an unused server module in the
 * browser does not fail on private variables the client must never see.
 */
export function getServerEnv(): ServerEnv {
  if (cachedServerEnv) return cachedServerEnv

  if (typeof window !== 'undefined') {
    throw new Error(
      'serverEnv was accessed in a browser bundle. Read a NEXT_PUBLIC_ value as a literal process.env.<KEY> instead.',
    )
  }

  try {
    cachedServerEnv = ServerEnvSchema.parse(process.env)
    return cachedServerEnv
  } catch (error) {
    if (error instanceof z.ZodError) {
      // console.error is intentional here, for fail-fast behavior.
      // This code runs before Payload starts its logger.
      // Environment validation failures need immediate, visible feedback.
      console.error('❌ Environment validation error (server):')
      console.error(error.issues)
      console.error('\nCheck your .env file and compare with .env.example for required variables.')
      throw new Error(
        'Invalid server environment variables. Check the error details above and verify your .env file matches .env.example requirements.',
      )
    }
    throw error
  }
}

/**
 * Validated server-side environment variables.
 *
 * Reading any property validates the environment once, and caches the
 * result. The proxy keeps the old `serverEnv.NAME` call sites working, while
 * it avoids eager validation if this module ends up bundled into
 * client-side admin code.
 */
export const serverEnv = new Proxy({} as ServerEnv, {
  get(_target, prop: string | symbol) {
    if (typeof prop === 'symbol') {
      if (prop === Symbol.toStringTag) return 'ServerEnv'
      return undefined
    }

    return getServerEnv()[prop as keyof ServerEnv]
  },
  getOwnPropertyDescriptor(_target, prop: string | symbol) {
    const env = getServerEnv()
    if (!(prop in env)) return undefined

    return {
      configurable: true,
      enumerable: true,
      value: env[prop as keyof ServerEnv],
    }
  },
  has(_target, prop: string | symbol) {
    return prop in getServerEnv()
  },
  ownKeys() {
    return Reflect.ownKeys(getServerEnv())
  },
})

/**
 * The We Meditate Web origin live preview frames: `WEMEDITATE_PREVIEW_URL`, or
 * `WEMEDITATE_WEB_URL` when that is unset. The CSP `frame-src` and the `csrf`
 * allowlist admit the same origin, so the panel can load and sign in.
 */
export function weMeditatePreviewUrl(): string {
  return serverEnv.WEMEDITATE_PREVIEW_URL ?? serverEnv.WEMEDITATE_WEB_URL
}

// Re-export the client type, for convenience in server code. There is no
// `clientEnv` value to re-export — see the note at the top of `./client`.
export type { ClientEnv } from './client'
