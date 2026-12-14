/**
 * What this process knows about its own deployment — which environment it is,
 * which build is serving, and the host it answers on. Every value is injected
 * by the platform (Railway, Next, npm), so none is declared in `.env.example`
 * and none belongs in `ServerEnvSchema`.
 *
 * ⚠ **This is the one module that reads raw `process.env` for a platform
 * value**, and `eslint.config.mjs` lists it as such. Deliberately NOT exported
 * from `@/lib/env`'s barrel: that barrel pulls in the validated `serverEnv`
 * parse, and both Sentry call sites below run during Next.js
 * `instrumentation.register()`, before that parse is safe to depend on — as
 * does the health route, which has to answer even when the parse would throw.
 * Import this module by its deep path.
 */

/**
 * The current Railway environment name, or `undefined` off-Railway (local, CI,
 * test). Prefers `RAILWAY_ENVIRONMENT_NAME`, falling back to the legacy
 * `RAILWAY_ENVIRONMENT` (`scripts/postinstall.cjs` confirms the latter is set on
 * Railway). Production is `production`; PR previews are `pr-<number>` (see
 * RAILWAY_RUNBOOK.md). Both vars are present at build + runtime.
 */
export const railwayEnvironmentName = (): string | undefined =>
  process.env.RAILWAY_ENVIRONMENT_NAME ?? process.env.RAILWAY_ENVIRONMENT

/**
 * The name an error report's `environment` FIELD carries — what `Sentry.init`
 * is given, and what the environment selector and the alert rules read. No
 * capture adds a tag beside it (`src/plugins/sentry/capture.ts`).
 *
 * ⚠ **`NODE_ENV` alone cannot tell a PR preview from production** — Railway
 * builds a preview with `NODE_ENV=production`, so every preview error used to
 * land in the production Sentry project tagged `environment: production`, and a
 * test-generated preview 500 read as a live production regression (#733).
 *
 * So the Railway environment name wins where there is one: `production` on
 * production, `pr-<number>` on a preview. Off-Railway there is no name, and
 * `NODE_ENV` is the honest answer — that is what keeps a local run reporting
 * `development`.
 *
 * ⚠ **`undefined` is not a neutral answer to Sentry.** `DEFAULT_ENVIRONMENT`
 * in `@sentry/core` is the literal string `production`, and `prepareEvent`
 * applies it (`event.environment || environment || DEFAULT_ENVIRONMENT`), so
 * returning `undefined` would tag the event with the exact value #733 is
 * about. Next always sets `NODE_ENV`, so that branch is unreachable in this
 * app — it is typed `string | undefined` because the environment does not
 * guarantee otherwise, not because a missing name is safe.
 */
export const deploymentEnvironment = (): string | undefined =>
  railwayEnvironmentName() ?? process.env.NODE_ENV

/**
 * The same name, for code that runs in the **browser**, which reads no
 * environment at runtime. `next.config.ts`'s `env` block inlines the value at
 * build time and this reads it back — why that shape, and why `clientEnv`
 * cannot carry the key, is in `docs/environment.md` →
 * `NEXT_PUBLIC_DEPLOYMENT_ENVIRONMENT` (#737).
 *
 * ⚠ **Both reads must stay literal `process.env.<KEY>` member expressions.**
 * Next's DefinePlugin substitutes those and nothing else, so destructuring or
 * a computed key silently yields `undefined` here.
 *
 * The `?? process.env.NODE_ENV` keeps this honest outside a Next build — the
 * unit lane, and any consumer Next did not compile — where nothing inlines the
 * key at all.
 */
export const clientDeploymentEnvironment = (): string | undefined =>
  process.env.NEXT_PUBLIC_DEPLOYMENT_ENVIRONMENT ?? process.env.NODE_ENV

/**
 * The Railway domain this deployment is actually served on, or `undefined`
 * off-Railway. Not the app's own public URL — a preview is reached through the
 * Worker at a fixed address, and both are needed (`@/lib/utilities/serverUrl`).
 */
export const railwayPublicDomain = (): string | undefined =>
  process.env.RAILWAY_PUBLIC_DOMAIN?.trim() || undefined

/**
 * Which commit is serving, as Railway injects it, or `undefined` off-Railway.
 *
 * ⚠ **The only value that says WHICH commit.** The package version is
 * identical on every commit, so CI could confirm a preview was up and never
 * that it had caught up with the push — it then filled and tested the deploy
 * before (`scripts/get-railway-preview-url.ts`, #1124).
 */
export const servingCommitSha = (): string | undefined => process.env.RAILWAY_GIT_COMMIT_SHA

/** The package version npm started this process with, or `undefined` outside npm. */
export const servingVersion = (): string | undefined => process.env.npm_package_version
