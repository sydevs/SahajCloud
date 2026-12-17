/**
 * Which deployment this is, and which build is serving it. Railway and npm
 * inject every value, so none is declared in `.env.example` or in
 * `ServerEnvSchema`. Which runtime or phase the process is **in** is a
 * different question, and its readers hold it themselves.
 *
 * ⚠ **Deliberately NOT in `@/lib/env`'s barrel**, which pulls in the
 * `serverEnv` parse: the Sentry call sites run during
 * `instrumentation.register()` and the health route must answer even where
 * that parse would throw. Import it by its deep path.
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
 * The name an error report's `environment` FIELD carries — what `Sentry.init` is
 * given. No capture adds a tag beside it (`src/plugins/sentry/capture.ts`).
 *
 * ⚠ **`NODE_ENV` alone cannot tell a PR preview from production**: Railway builds
 * a preview with `NODE_ENV=production`, so the Railway name must win (#733).
 *
 * ⚠ **`undefined` is not a neutral answer to Sentry.** `DEFAULT_ENVIRONMENT` in
 * `@sentry/core` is the literal string `production`, and `prepareEvent` applies it,
 * so returning `undefined` would tag the event with the exact value #733 is about.
 * It is typed `string | undefined` only because the environment guarantees nothing.
 */
export const deploymentEnvironment = (): string | undefined =>
  railwayEnvironmentName() ?? process.env.NODE_ENV

/**
 * The same name, for code that runs in the **browser**, which reads no
 * environment at runtime: `next.config.ts`'s `env` block inlines the value at
 * build time. Why that shape, and why `clientEnv` cannot carry the key, is in
 * `docs/environment.md` → `NEXT_PUBLIC_DEPLOYMENT_ENVIRONMENT` (#737).
 *
 * ⚠ **Both reads must stay literal `process.env.<KEY>` member expressions.**
 * Next's DefinePlugin substitutes those and nothing else, so destructuring or
 * a computed key silently yields `undefined` here.
 *
 * Nothing inlines the key outside a Next build, hence the `NODE_ENV` fallback.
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
