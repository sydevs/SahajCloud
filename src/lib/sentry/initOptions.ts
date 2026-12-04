import type { init } from '@sentry/nextjs'

const NETWORK_IDENTITY_KEYS = ['forwarded', '-ip', 'remote-', 'via', '-user']

/**
 * The posture both `Sentry.init` calls share, spread into each: Sentry's own
 * spelling of the v10 default (`sendDefaultPii` unset), which v11 removed.
 *
 * ⚠ **Never leave `dataCollection` unset.** v11's default collects user info
 * and IPs, cookies, every request and response body, and `pg` bound
 * parameters (#529) — on the server through the @sentry/node HTTP and `pg`
 * instrumentation that tracing turns on. The upgrade note is
 * https://docs.sentry.io/platforms/javascript/guides/nextjs/migration/v10-to-v11/.
 *
 * `attachStacktrace: false` keeps a `captureMessage` grouped by its message,
 * as every reporting site here was written to expect. v11 defaults it on,
 * which attaches a synthetic stack and regroups those issues.
 */
// `@sentry/core` exports the type by name, but only `@sentry/nextjs` is a direct dependency.
export const SENTRY_INIT_OPTIONS = {
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: {
      request: { deny: NETWORK_IDENTITY_KEYS },
      response: { deny: NETWORK_IDENTITY_KEYS },
    },
    httpBodies: [],
    urlQueryParams: { deny: NETWORK_IDENTITY_KEYS },
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    graphQL: { document: false, variables: false },
    // v10 resolved this to 7 rather than its own documented 5, because the
    // ContextLines integration used 7. v11 resolves it to 5.
    frameContextLines: 7,
  },
  attachStacktrace: false,
} satisfies Parameters<typeof init>[0]
