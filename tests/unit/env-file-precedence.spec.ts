import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import dotenv from 'dotenv'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Guards how the CLI-side entry points load `.env` files.
 *
 * Seeding a remote target takes its admin credentials from the shell:
 *
 *   ADMIN_TOKEN=… pnpm seed translations
 *
 * That only works while the loaders leave an already-set variable alone. The
 * original pair — `dotenv.config({ path: '.env' })` followed by
 * `dotenv.config({ path: '.env.local', override: true })` — did not: the blank
 * `ADMIN_TOKEN=` that local dev keeps in `.env.local` overwrote the value
 * passed on the command line, and `seeds/env.ts` then rejected it as missing.
 *
 * Three assertions below, because no one of them holds alone: the first pins
 * dotenv's own precedence semantics (an upgrade could change them), the second
 * pins that `loadEnvFiles` — the one `dotenv.config` call in the tree — asks
 * for those semantics, and the third pins that nothing else loads env files,
 * which is what keeps the second a statement about every entry point.
 */

const REPO_ROOT = path.resolve(__dirname, '../..')

describe('env-file precedence', () => {
  let fixtureDir: string
  let envPath: string
  let envLocalPath: string

  beforeAll(() => {
    fixtureDir = mkdtempSync(path.join(tmpdir(), 'env-precedence-'))
    envPath = path.join(fixtureDir, '.env')
    envLocalPath = path.join(fixtureDir, '.env.local')

    // `BLANK_IN_LOCAL` reproduces the ADMIN_TOKEN shape exactly: a real value
    // in the shell, an empty assignment in .env.local.
    writeFileSync(envPath, 'SHARED=from_env\nONLY_IN_ENV=env_value\n')
    writeFileSync(
      envLocalPath,
      'SHARED=from_env_local\nONLY_IN_LOCAL=local_value\nBLANK_IN_LOCAL=\n',
    )
  })

  afterAll(() => {
    rmSync(fixtureDir, { recursive: true, force: true })
  })

  /** Load the fixtures the way the source does, into a throwaway env object. */
  function load(shellEnv: Record<string, string>): Record<string, string> {
    const processEnv = { ...shellEnv }
    dotenv.config({ path: [envLocalPath, envPath], processEnv, quiet: true })
    return processEnv
  }

  it('lets the shell win over both files', () => {
    const env = load({ SHARED: 'from_shell', BLANK_IN_LOCAL: 'prod-password' })

    expect(env.SHARED).toBe('from_shell')
    // The regression: a blank assignment in .env.local must not erase this.
    expect(env.BLANK_IN_LOCAL).toBe('prod-password')
  })

  it('lets .env.local win over .env when the shell is silent', () => {
    const env = load({})

    expect(env.SHARED).toBe('from_env_local')
    expect(env.BLANK_IN_LOCAL).toBe('')
  })

  it('still loads keys that only .env defines', () => {
    const env = load({})

    expect(env.ONLY_IN_ENV).toBe('env_value')
    expect(env.ONLY_IN_LOCAL).toBe('local_value')
  })

  it('asks for those semantics in the one place that loads env files', () => {
    const HELPER = 'src/lib/utilities/loadEnvFiles.ts'

    expect(findMatchingLines('dotenv.config(').map(({ file }) => file)).toEqual([HELPER])

    // From the call onward, so the docblock naming `override: true` as the thing
    // never to reintroduce does not read as the call passing it.
    const helper = readFileSync(path.join(REPO_ROOT, HELPER), 'utf-8')
    const call = helper.slice(helper.indexOf('dotenv.config('))

    expect(call, 'must not pass override: true').not.toContain('override')
    expect(call, 'must load .env.local ahead of .env').toContain("['.env.local', '.env']")
    // dotenv 18 reports every `config()` call on stderr unless told not to, so each script
    // run, and each seed, would open with a line about its own env files.
    expect(call, 'must pass quiet: true').toContain('quiet: true')
  })

  it('has no entry point loading env files for itself', () => {
    // The helper is the only door, so a new script cannot quietly adopt its own
    // precedence rules — reaching dotenv at all is what this refuses.
    expect(findMatchingLines("from 'dotenv'", ['seeds', 'scripts'])).toEqual([])
  })
})

/** Lines containing `needle` under the given directories. */
function findMatchingLines(
  needle: string,
  dirs: string[] = ['seeds', 'scripts', 'src'],
): { file: string; line: string }[] {
  const results: { file: string; line: string }[] = []

  for (const dir of dirs) {
    for (const file of walkTypeScript(path.join(REPO_ROOT, dir))) {
      for (const line of readFileSync(file, 'utf-8').split('\n')) {
        if (line.includes(needle)) {
          results.push({ file: path.relative(REPO_ROOT, file), line })
        }
      }
    }
  }

  return results
}

function walkTypeScript(dir: string): string[] {
  const files: string[] = []

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'cache') continue

    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkTypeScript(full))
    } else if (entry.name.endsWith('.ts')) {
      files.push(full)
    }
  }

  return files
}
