/**
 * Environment Variable Validation for Seed Scripts
 *
 * This module provides type-safe environment variable validation for seed scripts only.
 * Maintains strict separation from the main application environment configuration.
 */
import { z } from 'zod'

import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

// Before the IIFE below parses process.env, which it does at module load.
loadEnvFiles()

/**
 * Make a var optional *and* tolerate an empty value.
 *
 * A bare `.optional()` only accepts `undefined`, so `FOO=` in a .env file (an
 * empty string) still fails the inner rules. Deliberately blanking a credential
 * you do not need — as local dev does, where auto-login means `pnpm seed` needs
 * none — should read as "unset", not as a validation error.
 */
function emptyAsUndefined<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((value) => (value === '' ? undefined : value), schema.optional())
}

/** Seed scripts environment variables schema */
const SeedEnvSchema = z.object({
  /**
   * A manager's session token, for a seed run against a REMOTE target.
   *
   * ⚠ **There is no password to send instead** (#840). `POST /api/managers/login`
   * answers 403 everywhere, so a remote run carries a token its operator already
   * holds — the `payload-token` of their own admin session, which
   * `scripts/redeem-signin-link.ts --seed` sets for one run from a sign-in link.
   * Local runs need none: auto-login covers them.
   */
  ADMIN_TOKEN: emptyAsUndefined(z.string().min(1)),

  /**
   * The Cloudflare Access service token that reaches a gated preview.
   *
   * A preview of this repo answers only at `pr-<n>.cloud-preview.sydevelopers.com`,
   * behind Access, so a run targeting one attaches these to every request or
   * every one is answered with a login page instead. Both or neither: a blank
   * client id reads to Access as a failed service-token attempt and is logged as
   * one.
   */
  CF_ACCESS_CLIENT_ID: emptyAsUndefined(z.string().min(1)),
  CF_ACCESS_CLIENT_SECRET: emptyAsUndefined(z.string().min(1)),

  /**
   * Server port number
   * Used to construct target URL for seed operations
   */
  PORT: z.coerce.number().int().min(1).max(65535).optional().default(3000),

  /**
   * Sahaj Cloud server URL
   * Target URL for seed operations
   */
  SAHAJCLOUD_URL: z.url().optional(),
})

// Type inference for TypeScript
export type SeedEnv = z.infer<typeof SeedEnvSchema>

/**
 * Validated seed environment variables
 *
 * Throws validation error if seed script environment is invalid.
 * Provides type-safe access to seed-specific environment variables.
 */
export const seedEnv = (() => {
  try {
    return SeedEnvSchema.parse(process.env)
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error('❌ Seed environment validation error:')

      console.error(error.issues)

      console.error('\nCheck your .env file for seed script variables.')
      throw new Error(
        'Invalid seed environment variables. Check the error details above and verify your .env file.',
      )
    }
    throw error
  }
})()
