import type { init } from '@sentry/nextjs'

const NETWORK_IDENTITY_KEYS = ['forwarded', '-ip', 'remote-', 'via', '-user']

/**
 * What both `Sentry.init` calls let the SDK collect: Sentry's own spelling of
 * the v10 default (`sendDefaultPii` unset), which v11 removed.
 *
 * ⚠ **Never leave `dataCollection` unset.** v11's default collects user info
 * and IPs, cookies, every request and response body, and `pg` bound
 * parameters (#529). The upgrade note is
 * https://docs.sentry.io/platforms/javascript/guides/nextjs/migration/v10-to-v11/.
 */
// `@sentry/core` exports the type by name, but only `@sentry/nextjs` is a direct dependency.
export const SENTRY_DATA_COLLECTION = {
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
} satisfies NonNullable<Parameters<typeof init>[0]['dataCollection']>
