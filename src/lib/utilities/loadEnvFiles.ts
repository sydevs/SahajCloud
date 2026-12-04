import dotenv from 'dotenv'

/**
 * Load `.env.local` then `.env` into `process.env`, the way Next.js resolves
 * them: the real shell environment wins, then `.env.local`, then `.env`.
 * dotenv walks the array in order and never overwrites a key that is already
 * set, so listing `.env.local` first gives all three rules at once.
 *
 * Every CLI-side entry point — the operator scripts and the seed importers —
 * calls this instead of spelling the options itself, so the rules below cannot
 * hold in fourteen places and lapse in the fifteenth.
 *
 * ⚠ Do NOT reintroduce `override: true`: it lets a blank `FOO=` in a file
 * clobber a credential passed on the command line, which is how a production
 * `ADMIN_TOKEN=… pnpm seed` lost its token to the empty assignment local dev
 * keeps in `.env.local` (see tests/unit/env-file-precedence).
 *
 * `quiet` is not cosmetic either: dotenv reports every `config()` call on
 * stderr without it, so each script run would open with a line about its own
 * env files.
 *
 * @param processEnv Where to write the values. Defaults to `process.env`; a
 *   test passes a throwaway object to assert the precedence rules.
 */
export function loadEnvFiles(processEnv?: NodeJS.ProcessEnv): void {
  dotenv.config({
    path: ['.env.local', '.env'],
    quiet: true,
    ...(processEnv && { processEnv }),
  })
}
