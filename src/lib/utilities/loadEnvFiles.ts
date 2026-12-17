import dotenv from 'dotenv'

/**
 * Load `.env.local` then `.env` into `process.env`, the way Next.js resolves
 * them: the real shell environment wins, then `.env.local`, then `.env`. dotenv
 * walks the array in order and never overwrites a key already set, so listing
 * `.env.local` first gives all three rules at once (tests/unit/env-file-precedence).
 *
 * Every CLI-side entry point — the operator scripts and the seed importers —
 * calls this instead of spelling the options itself.
 *
 * @param processEnv Where to write the values. Defaults to `process.env`; a
 *   test passes a throwaway object to assert the precedence rules.
 */
export function loadEnvFiles(processEnv?: NodeJS.ProcessEnv): void {
  dotenv.config({
    path: ['.env.local', '.env'],
    // `quiet` is not cosmetic: without it dotenv reports every `config()` call
    // on stderr, so each script run opens with a line about its own env files.
    quiet: true,
    // ⚠ `override: false` is stated, not defaulted: dotenv 18 fills an omitted
    // option from `DOTENV_OVERRIDE` / `DOTENV_CONFIG_OVERRIDE` in the environment,
    // so an unstated `override` is one shell variable from `true` — where a blank
    // `FOO=` in a file clobbers a credential passed on the command line.
    override: false,
    ...(processEnv && { processEnv }),
  })
}
