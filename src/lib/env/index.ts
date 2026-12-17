/**
 * Barrel for server-side environment validation. `@/lib/env/client` holds the
 * `NEXT_PUBLIC_*` schema the server schema extends; `@/lib/env/server` validates
 * every variable lazily, client ones included, and this file re-exports it.
 *
 * **Import this from server code only** — `serverEnv` throws when read in a
 * browser bundle. Browser code reads a literal `process.env.NEXT_PUBLIC_*` member
 * expression instead, the only form Next substitutes (#760).
 */

// Re-export everything from server module for backwards compatibility
export { serverEnv, weMeditatePreviewUrl } from './server'
