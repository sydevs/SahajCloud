/**
 * Pins `seeds/lib/dataFiles.ts` as the whole registry.
 *
 * A path an importer loads but nobody registers reads from disk, which a
 * deployed route cannot do (`next.config.ts` drops `seeds/**` from the build
 * trace, #471) — so the script works locally and fails against every deployed
 * target. The ten `sy-atlas-translations` locale files once were exactly that.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { SCRIPT_DATA_FILES } from '../../seeds/lib/dataFiles'
import { EXPECTED_COUNTS } from '../../seeds/lib/expectedCounts'

describe('seed data file registry', () => {
  it('registers a file that exists on disk, for every script', () => {
    const registered = Object.values(SCRIPT_DATA_FILES).flatMap((files) => files ?? [])

    for (const filePath of registered) {
      expect(existsSync(path.resolve(process.cwd(), filePath)), filePath).toBe(true)
    }
  })
})

/**
 * The two registries TypeScript cannot check, and the one the route reads. `VALID_SCRIPTS` in
 * `run.ts` is an array and `getImporter`'s `switch` falls through to `null`, so a script left out
 * of either is accepted by `tsc` and refused only at run time — what `seeds/AGENTS.md`'s checklist
 * prevents. Read as source text: importing `run.ts` runs `main()`, and the route loads the config.
 */
describe('the registries TypeScript cannot check', () => {
  const read = (relative: string) => readFileSync(path.resolve(process.cwd(), relative), 'utf-8')

  const scripts = Object.keys(EXPECTED_COUNTS)

  it('names every script in the CLI, which holds a plain array', () => {
    const cli = read('seeds/run.ts')
    const listed = cli.slice(
      cli.indexOf('const VALID_SCRIPTS'),
      cli.indexOf('const SCRIPT_DESCRIPTIONS'),
    )

    for (const script of scripts) expect(listed, script).toContain(`'${script}'`)
  })

  it('names every script in the seed route, whose switch falls through to null', () => {
    const route = read('src/app/(payload)/api/seed/[script]/route.ts')

    for (const script of scripts) expect(route, script).toContain(`case '${script}':`)
  })
})
