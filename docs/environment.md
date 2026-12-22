# Environment Setup

## Required Environment Variables

Copy `.env.example` and configure it.

⚠ **The tracked `.env` holds no production credential.** This repository is public, so `.env` carries only local defaults that a worktree needs on checkout. Where one of those is secret-shaped — `PAYLOAD_SECRET`, `LIVE_PREVIEW_SIGNING_KEY`, `TURNSTILE_SECRET_KEY` — the comment beside it says why publishing that value costs nothing, and production sets its own. A real credential goes in `.env.local`, which is gitignored (`.env*.local`). That includes `SENTRY_AUTH_TOKEN` (source-map upload at build; the Railway service must carry its own). A value committed once is public for good: rotate it at the provider, because removing it from the file does not help (#877).

### Core

- `PAYLOAD_SECRET` — secret key for authentication (min 32 chars).
- `DATABASE_URL` — PostgreSQL connection string: `postgres://user:password@host:5432/dbname`.
- `NEXT_PUBLIC_LOG_LEVEL` — `silent` | `error` | `warn` | `info` | `debug`, for the server Pino logger and the client logger.
- `RESEND_API_KEY` — Resend API key. Falls back to a mock in dev.
- `RESEND_WEBHOOK_SECRET` — the `whsec_…` signing secret of the Resend webhook subscribed to `email.bounced` at `/api/webhooks/resend` (production only; `docs/rules/email.md`). Unset, the route answers 503 and reports it.
- `TURNSTILE_SECRET_KEY`, `TURNSTILE_SITE_KEY` — the Cloudflare Turnstile pair, both held here: the secret verifies every public write, and the site key renders the Atlas widget's challenge page (`GET /api/atlas/challenge`). `.env` carries Cloudflare's always-passes test pair. Production sets both — see `DEPLOYMENT.md` → Captcha.
- `LEMONFOX_API_KEY` — Lemonfox speech-to-text key, for meditation transcripts. Optional, and an empty value counts as unset. Without it transcription is unavailable: a request writes a failed transcript row saying so, queues no job, and nothing stands in for the real text.

### Storage (R2, S3-compatible)

R2 is used in both dev and prod. Local file storage applies automatically when credentials are unset.

- `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` — bucket and credentials, under R2 → Buckets.
- `CLOUDFLARE_ACCOUNT_ID` (Account Home) — derives the S3 endpoint: `https://{CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`, region `auto`.
- `CLOUDFLARE_R2_DELIVERY_URL`, `CLOUDFLARE_IMAGES_DELIVERY_URL`, `CLOUDFLARE_STREAM_DELIVERY_URL` — public delivery base URLs (copy the base from any existing delivery or player URL, drop the id).
- `CLOUDFLARE_API_KEY` — an account-owned token (Manage Account → Account API Tokens), so it
  outlives any one person's access. The app needs exactly: Account Cloudflare Images:Edit,
  Stream:Edit and Browser Rendering:Edit (`VerifyEmbeds`), and the `sydevelopers.com` zone's
  Cache Purge (purge-on-write, with `CLOUDFLARE_ZONE_ID`). CI's org secret `CLOUDFLARE_API_TOKEN`
  is a different token with its own, wider scope (`DEPLOYMENT.md` → Previews,
  `docs/rules/storage.md` → Cleanup). ⚠ Too narrow, and Cloudflare answers
  `10000: Authentication error`, a shape that reads as a wrong token rather than a narrow one.
- `CLOUDFLARE_STREAM_WEBHOOK_SECRET` — HMAC secret for the Stream webhook (production only).

### Claude-usable credentials (`.env.claude.local`)

Separate from `.env`, gitignored, and never committed. It lets an agent operate infrastructure directly.

| Key                              | What it opens                                                                                                                                                                                                                                                                                                                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_CLAUDE_KEY`          | Cloudflare API token — Cache Rules on the `sydevelopers.com` zone.                                                                                                                                                                                                                                                           |
| `ADMIN_PASSWORD`                 | **Spent.** `POST /api/managers/login` answers 403 on every environment since #840, so this value opens nothing. Production admin access is an emailed sign-in link, or `pnpm tsx scripts/signin-link.ts <email>` when mail is down, and a remote seed run carries that session's token as `ADMIN_TOKEN` (`seeds/AGENTS.md`). |
| `MAILPIT_URL`, `MAILPIT_UI_AUTH` | The Mailpit capture inbox, and its login — what the `preview-*-emails` scripts post with, and what opens their links (`docs/rules/email.md`). The Claude cloud environment carries both.                                                                                                                                     |
| `SMTP_URL`                       | Mailpit's SMTP ingress, for mail the app sends under `pnpm dev`.                                                                                                                                                                                                                                                             |

```bash
set -a; . ./.env.claude.local; set +a
```

Never echo these values, redact anything derived from them, and delete any scratch token when done.

**Check here before you report a credential unavailable.** The `CLOUDFLARE_*` variables in `.env` are runtime config only and cannot edit a Cache Rule. That, plus an unauthenticated Railway CLI, does not mean no usable token exists.

The "Admin Access" section in `AGENTS.md` covers each environment's way in; none of them is `ADMIN_PASSWORD`.

### Live Preview URLs

- `WEMEDITATE_WEB_URL` — required. We Meditate's public origin: the Atlas canonical fallback (with `WEMEDITATE_ATLAS_BASE_PATH`), the event-verification page's link to the map, and every public page URL. Its host and subdomains may also frame the Atlas challenge page. Production is `https://wemeditate.com`.
- `WEMEDITATE_PREVIEW_URL` — optional. Where live preview frames the We Meditate app — Pages, Meditations, Lectures and both We Meditate globals — and the origin the CSP `frame-src` and the `csrf` allowlist admit for it. Unset, all three use `WEMEDITATE_WEB_URL`. ⚠ **Temporary**: production sets it to `https://wemeditate-web.contact-c66.workers.dev` only because `wemeditate.com` still serves the old site. Delete it the day the new app serves `wemeditate.com`; nothing else changes.
- `SAHAJATLAS_URL` — required. Sahaj Atlas preview URL, for the same purposes plus the `csrf` allowlist, and the same challenge-page allowance. Not a canonical base — the Atlas host is `noindex`, so `webUrl` never points at it.

  ⚠ **Neither variable covers a PR preview**, which lands on the Cloudflare account's Workers subdomain rather than under either host. `src/endpoints/atlas/challenge/challengeRequest.ts` lists that subdomain outright, and says why it is safe to.

  ⚠ **This is `https://sahajatlas.com`, the replacement.** `atlas.sydevelopers.com` is the legacy service: it serves none of the document paths the Live Preview panel points at, so preview aimed there 404s. Production carried the legacy value (visible in the admin's own CSP `frame-src`), which is why atlas live preview did not work. Changing it moves the preview target, the CSP `frame-src` and the `csrf` allowlist together.

  `frame-src` admits `https://sahajatlas.com` whatever this says, because the admin's Public Map (`/admin/map`) always frames the live atlas — never this variable, which locally names a dev build.

- `WEMEDITATE_ATLAS_BASE_PATH` — optional, default `/map`. Feeds the fallback `webUrl` for a region no client owns: `WEMEDITATE_WEB_URL + WEMEDITATE_ATLAS_BASE_PATH + webPath`.

Neither URL takes a trailing slash, since both are used as prefixes and compared against `Origin` headers. **Restart `next dev` after you change these** — `next.config.ts` bakes the CSP allowlist at boot, so a stale server blocks the preview iframe (`ERR_BLOCKED_BY_CSP`).

### The live-preview signing key

- `LIVE_PREVIEW_SIGNING_KEY` — optional. Ed25519 **private** key that signs the short-lived token on a live-preview URL: base64 of a private JWK, which carries the public half beside the private one so this single variable also verifies a token forwarded back. Generate with `pnpm generate:preview-keypair`.

The matching **public** key is committed into each consumer that verifies tokens (`PUBLIC__LIVE_PREVIEW_VERIFY_KEY` in WeMeditateWeb, `VITE_LIVE_PREVIEW_VERIFY_KEY` in SahajAtlasWeb). It is not a secret, and that is the point of signing rather than sharing a symmetric secret: SahajAtlasWeb ships as a public bundle, so any key it holds is published — a verification key being published costs nothing, a signing key being published is the whole vulnerability.

The token carries `{ exp }` and nothing else. An audience claim naming the API-client role was dropped in #788: the client key on the request already decides which collections are readable, so the claim only narrowed which _surface_ a leaked token unlocked drafts on, never what it could reach.

This replaces putting `SAHAJCLOUD_PREVIEW_SECRET` on the URL. A long-lived symmetric secret in a URL leaks permanently to everything that reads a URL — browser history, `Referer`, Sentry session replay, and an analytics script that posts `location.href`. A token expires in 45 minutes on its own.

**Unset, live preview is simply not offered**: `mintLivePreviewToken` returns `null` and the panel lands on the "unavailable" page. A fresh checkout or a preview deploy without the variable runs normally. That is deliberate — a missing key should not stop the CMS booting.

⚠ **Rotating invalidates every outstanding token at once.** They live 45 minutes, so the blast radius is one editing session, but roll the consumers' public key in the same window or every panel shows the unavailable page until they catch up.

### SYCenters sync

- `SYCENTERS_APP_ID`, `SYCENTERS_ACCESS_TOKEN` — optional. The `app` and `accessToken` headers sycenters.org issued us (info@sycenters.org), read by the monthly `syncSyCenters` job (`src/plugins/eventImport/sycenters/`). Set them on production only: a PR preview runs no schedule. Unset, a run reports itself unconfigured and imports nothing.

## Secret scanning

Two guards stand between a credential and this public repository, and neither covers the other.

**GitHub push protection** refuses a push carrying a known provider token, before the token is ever published. Rotate the value at the provider first, then strip it from the commits and push again. Take GitHub's bypass only for a value you have confirmed is not a credential — and allowlist it below in the same change, or the second guard turns the pull request's checks red.

**The `Secret Scan` job** (`.github/workflows/ci.yml`) runs gitleaks over the commits a pull request adds, so a secret committed and then deleted inside one branch still fails. It covers what push protection cannot: this repository's own secrets — `PAYLOAD_SECRET`, `LIVE_PREVIEW_SIGNING_KEY`, `PREVIEW_PROXY_SECRET`, `ADMIN_TOKEN` — any high-entropy string, and every provider GitHub has no pattern for. ⚠ **It reports; it does not yet block.** Only a check named in the "Protect Main Branch" ruleset stops a merge, as `Dependency Review / review` is, so until a repository admin adds `Secret Scan / scan` there a red scan is advisory and a human has to read it.

**The scanner is shared; the allowlist is not.** The job calls `sydevs/claude-workflow`'s `secret-scan.yml`, which owns the pinned gitleaks version and the range every sydevs repo scans. `.gitleaks.toml` is read from the branch under test, so this repository's entries stay in this repository.

**To add a committed default the job flags**, put the value itself in `.gitleaks.toml`, as an anchored `regexes` entry under whichever allowlist it belongs to, with a one-line comment saying why publishing it costs nothing — never a `paths` entry, for the reason that file's own header gives. Confirm the entry before you push, with the range the job itself scans:

```bash
gitleaks git --no-banner --redact --log-opts="origin/main..HEAD"
```

A generated file whose values are hashes by construction is the one exception: a single entry joins its path to the value's exact shape and the one rule it trips, with `condition = "AND"`, so the path never stands alone. The machine translations' `sources` hashes (`textHash`, 14 hex digits) are that entry — a key named `auth.login.password_label` beside one reads to `generic-api-key` as a credential.

`gitleaks dir . --no-banner --redact` sweeps the working tree instead, which is the check for a fresh clone. ⚠ It reads **gitignored** files too, `.env.local` and `.env.claude.local` among them, so on a configured checkout it reports the real credentials there. Rotate or move one of those; never allowlist it.

## Environment Variable Validation

Zod validates every variable in `src/lib/env/`: `ClientEnvSchema` (`src/lib/env/client.ts`) declares the `NEXT_PUBLIC_*` ones, and `ServerEnvSchema` (`src/lib/env/server.ts`) extends it with the secrets and API keys. Server code reads the lot through `serverEnv`, which parses lazily and caches. To add one: add it to the right schema with a Zod rule, update `.env.example`, and run `pnpm generate:types` if needed.

⚠ **`serverEnv` is server-only, and there is no browser equivalent.** Browser code reads a `NEXT_PUBLIC_*` value as a **literal `process.env.<KEY>` member expression**, which is the only form Next substitutes at build time. A `clientEnv` object used to exist, parsed from a bare `process.env`; in a browser that is the empty stub from `next/dist/compiled/process`, so every key read through it was `undefined` and `Sentry.init` never ran client-side at all (#760). Anything that parses, destructures, or indexes `process.env` gives the browser nothing.

**One `NEXT_PUBLIC_*` key is deliberately absent from both**: `NEXT_PUBLIC_DEPLOYMENT_ENVIRONMENT` is written by the build, never by a person — see [set by the build, never by hand](#next_public_deployment_environment--set-by-the-build-never-by-hand) below. So `ClientEnvSchema` is the index of public variables you set, not of every public variable that exists.

⚠ **`no-restricted-properties` refuses a raw `process.env` read**, and `eslint.config.mjs` lists the files that may make one with the reason each cannot reach `serverEnv`: the Edge bundle, the modules that run before the parse is safe, and the browser literals above. A value the **platform** injects — Railway's environment name, domain and commit, npm's package version — is read by `src/lib/env/deploymentEnvironment.ts` instead, which is zod-free and deep-imported for that reason; such a value is declared in no schema and in no `.env.example`.

A missing `PAYLOAD_SECRET` or `DATABASE_URL` stops the app from starting. A missing Cloudflare credential in dev falls back to local storage. Production requires all four: `PAYLOAD_SECRET`, `DATABASE_URL`, the Cloudflare credentials, and `RESEND_API_KEY`.

## Railway Configuration

The Railway service builds with Railpack and starts with `pnpm start`. Those settings live on the service, not in this repository (`DEPLOYMENT.md` → Infrastructure Overview). Migrations apply automatically on boot, via `prodMigrations`.

### Preview environments provision their own admin

The account's address is a committed constant, `PREVIEW_ADMIN_ADDRESS` in `src/plugins/previewAdmin`. On every boot of a preview, `onInit` reconciles it — present, admin, and `_verified`. There is no environment variable to set and no CI secret to rotate.

**It stopped being a credential**, which is the whole of what #1081 changed. A preview answers only behind Cloudflare Access at `pr-<n>.cloud-preview.sydevelopers.com` and behind the shared-secret gate in `src/middleware.ts`, so who may ask is settled before a request arrives — and a preview then signs **any** manager in, which is how a reviewer checks what a region or event manager sees.

Production is detected by Railway's environment name, never `NODE_ENV`. Previews also run `NODE_ENV=production` — the same trap that once sent preview mail through Resend to real addresses. The gate also requires a Railway environment name at all, which keeps `onInit` inert and the account list off the sign-in page in local dev, CI, and both test lanes.

**Two variables a preview does need**, both a person's to set: `PREVIEW_PROXY_SECRET`, the value the Worker sends and `src/middleware.ts` compares — a preview with none refuses everything but its health route, which is the safe direction — and, in CI, the `github-ci` Access service token as `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET`, which the seed step and the smoke lane attach to every request. Neither is read through `serverEnv`: the first is read in the middleware bundle, which no schema describes, and the second never reaches the app at all.

⚠ **Whether a deployment is a preview is read from Railway's environment name, through `railwayEnvironmentName()`.** The gate, the sign-in bypass, the login page's account list and `getServerUrl()` all read that one answer, so they cover one set by construction — and it is an allowlist, `SahajCloud-pr-<n>`, not "any name but production": a `staging` environment is served at no fixed address and covered by no Access app, so the wider test published every manager's account there.

### `NEXT_PUBLIC_DEPLOYMENT_ENVIRONMENT` — set by the build, never by hand

Error reports name the deployment they came from, so a PR preview's noise never reads as a production incident (#733). Server-side that is `deploymentEnvironment()` (`@/lib/env/deploymentEnvironment`), which reads `RAILWAY_ENVIRONMENT_NAME` at runtime.

**A browser reads no environment at runtime**, so the client needs the name inlined at build time. `next.config.ts`'s `env` block derives `NEXT_PUBLIC_DEPLOYMENT_ENVIRONMENT` from the same Railway variables and Next inlines it into the bundle; `clientDeploymentEnvironment()` reads it back (#737).

Three consequences worth knowing:

- **Do not set this variable in the Railway dashboard.** The `env` block overrides a same-named process variable, and each Railway environment builds separately, so every environment — including a preview created next month — publishes its own name with no setup.
- **A bundle is fixed at build time.** That is correct here: a bundle only ever serves the deployment that built it.
- **Read it as a literal `process.env.<KEY>` member expression.** That is the only form Next substitutes, so `clientDeploymentEnvironment()` reads the key directly — the rule the ⚠ above states for every public variable.

### Local Development

```env
DATABASE_URL=postgres://user:password@localhost:5432/sy_devs_cms
PAYLOAD_SECRET=your-secret-here
R2_BUCKET=sahajcloud
R2_ACCESS_KEY_ID=your-key
R2_SECRET_ACCESS_KEY=your-secret
CLOUDFLARE_ACCOUNT_ID=your-account-id
CLOUDFLARE_API_KEY=your-token
CLOUDFLARE_IMAGES_DELIVERY_URL=https://imagedelivery.net/hash
CLOUDFLARE_STREAM_DELIVERY_URL=https://customer-code.cloudflarestream.com
CLOUDFLARE_R2_DELIVERY_URL=https://assets.sydevelopers.com
NEXT_PUBLIC_LOG_LEVEL=debug
WEMEDITATE_WEB_URL=http://localhost:5173
WEMEDITATE_ATLAS_BASE_PATH=/map
SAHAJATLAS_URL=http://localhost:5173
```

### Production (Railway)

Set variables in the Railway Dashboard (Service → Variables). They are encrypted at rest and injected at build and runtime. ⚠ **A dashboard edit is staged until someone clicks Deploy**: until then the running service does not have it, and `railway variables` does not list it. Deploying it restarts production. `SAHAJCLOUD_URL` must equal the public origin (`https://cloud.sydevelopers.com`) — it feeds CSP, CORS, and CSRF validation.

See [DEPLOYMENT.md](../DEPLOYMENT.md) for the full deployment configuration and troubleshooting.
