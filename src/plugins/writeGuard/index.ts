/**
 * Write Guard Plugin
 *
 * Project-wide anti-spam enforcement for client-originated collection writes
 * (Turnstile header, URL-in-text scan, disposable-email rejection), driven by
 * a per-collection policy map. See `writeGuardPlugin.ts` for the contract.
 */

export { writeGuardPlugin } from './writeGuardPlugin'
