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
 * ⚠ `override: false` is stated, not left to the default: dotenv 18 fills any
 * option the caller omits from `DOTENV_OVERRIDE` / `DOTENV_CONFIG_OVERRIDE` in
 * the environment, which dotenv 16 read only for the `dotenv/config`
 * preloader. So an unstated `override` is one shell variable away from `true`,
 * and `true` lets a blank `FOO=` in a file clobber a credential passed on the
 * command line — which is how a production `ADMIN_TOKEN=… pnpm seed` lost its
 * token to the empty assignment local dev keeps in `.env.local` (see
 * tests/unit/env-file-precedence).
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
    override: false,
    ...(processEnv && { processEnv }),
  })
}
