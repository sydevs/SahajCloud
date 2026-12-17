import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * `src/lib/` is for code shared across owners. A module in there with exactly **one** consumer is
 * not shared — it is that consumer's private code sitting in the commons, importable by anything
 * and read as general-purpose by anyone tracing the feature (`src/AGENTS.md`, rule 4). The rule
 * predates this check and had drifted: five modules had a single consumer each.
 */

const ROOT = resolve(__dirname, '../..')
const LIB = join(ROOT, 'src/lib')

/** Every source file that could import something, outside `src/lib` itself. */
function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full))
    else if (/\.tsx?$/.test(full)) out.push(full)
  }
  return out
}

/** Modules under `src/lib`, as their `@/lib/...` specifier. */
function libModules(): string[] {
  return sourceFiles(LIB)
    .filter((f) => !f.endsWith('.d.ts'))
    .map((f) => `@/lib/${relative(LIB, f).replace(/\.tsx?$/, '')}`)
}

/**
 * Config at the repo root that reads `src/lib` by relative path. These sit in
 * no directory the walk covers, and a module only one of them consumed would
 * otherwise read as one owner's private helper. `next.config.ts` reads three at
 * build time, the live atlas origin among them.
 */
const ROOT_CONSUMERS = ['next.config.ts']

/**
 * Every import in the tree, as `target module → files importing it`. One pass over the files, not
 * one per lib module: per-module scanning ran 1.4s alone and timed out at 8s in the parallel unit
 * lane. Both import forms resolve to one key, an absolute path without extension, so a sibling's
 * `./recipients` and `lib/notifications/index.ts`'s re-export both count against `recipients.ts`.
 */
function buildImportGraph(files: string[]): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>()

  for (const file of files) {
    const rel = relative(ROOT, file)
    const source = readFileSync(file, 'utf8')
    for (const [, specifier] of source.matchAll(/from '([^']+)'/g)) {
      const target = specifier!.startsWith('@/lib/')
        ? join(LIB, specifier!.slice('@/lib/'.length))
        : specifier!.startsWith('.')
          ? resolve(file, '..', specifier!)
          : null
      if (!target) continue
      const importers = graph.get(target) ?? new Set<string>()
      importers.add(rel)
      graph.set(target, importers)
    }
  }
  return graph
}

/** Files importing the module at `@/lib/<modulePath>`, however they spell it. */
function consumersOf(specifier: string, graph: Map<string, Set<string>>): string[] {
  const modulePath = specifier.replace('@/lib/', '')
  const importers = graph.get(join(LIB, modulePath)) ?? new Set<string>()
  // A module never counts as its own consumer.
  return [...importers].filter(
    (rel) => rel !== `src/lib/${modulePath}.ts` && rel !== `src/lib/${modulePath}.tsx`,
  )
}

/**
 * Modules that already had one consumer when this check was introduced: a baseline, not an
 * approval, and a list that should only ever shrink. An entry is either one owner's private helper
 * that should move (`utilities/weightedSample`), or the entry point of a cohesive folder whose
 * other files have other owners, justified here, not moved. Only the second admits a new entry.
 */
const KNOWN_SINGLE_CONSUMER = new Set<string>([
  '@/lib/atlasSidebar/getAtlasSidebarData',
  '@/lib/logger/clientLogger',
  '@/lib/meditations/framesBeyondDuration',
  '@/lib/meditations/meditationShape',
  '@/lib/notifications/sendRegistrationNotification',
  '@/lib/registrations/gating',
  // A plain-text→Lexical converter is general-purpose, so this is the "move
  // it" shape, not the "justify it" one. Its one consumer is now the class
  // import's `eventData.ts`.
  '@/lib/richEditor/plainTextToLexical',
  '@/lib/utilities/weightedSample',
  // The five below lost their second consumer when the three legacy intake
  // collections and their jobs were deleted (#800). Each is general-purpose
  // rather than one owner's private helper, so the question is where each
  // belongs now, not whether it is justified — a move, decided on its own.
  '@/lib/antiSpam/mxRecords',
  '@/lib/eventTitle/autoTitle',
  '@/lib/mapbox/geocoder',
  '@/lib/notifications/sendSubmissionReview',
  '@/lib/users/upsertUserByEmail',
])

describe('src/lib holds shared code only', () => {
  // `scripts/` and `seeds/` are in the graph because the email preview scripts import senders
  // directly and a seed importer is the second owner of several lib modules; both were outside it
  // until #681. `tests/` stays outside: nearly every lib module has a spec, so counting one would
  // read as "shared" for exactly the private helpers this catches.
  const graph = buildImportGraph([
    ...['src', 'scripts', 'seeds'].flatMap((dir) => sourceFiles(join(ROOT, dir))),
    ...ROOT_CONSUMERS.map((file) => join(ROOT, file)),
  ])

  it('has no module with exactly one consumer', () => {
    const offenders: string[] = []
    for (const specifier of libModules()) {
      if (KNOWN_SINGLE_CONSUMER.has(specifier)) continue
      const consumers = consumersOf(specifier, graph)
      if (consumers.length !== 1) continue
      const [only] = consumers
      // Consumed only from inside `src/lib` — that's a shared module split into
      // parts (a barrel and its members, an integration seam kept separately so
      // it unit-tests without booting its caller). The folder is the unit, and
      // whether *it* is shared is answered by its own entry point.
      if (only!.startsWith('src/lib/')) continue
      // Operator scripts are deliberately thin CLI wrappers with their routine
      // in lib, so it can be unit-tested without executing the script
      // (`scripts/AGENTS.md` records this per backfill). The script is
      // the wrapper, not the owner.
      if (only!.startsWith('scripts/')) continue
      // `src/lib/migrations/` is the one folder a migration may import from
      // (`src/AGENTS.md`), so "move it beside its consumer" has no answer: that
      // consumer is frozen generated output, and the second one is a migration
      // nobody has written yet.
      if (specifier.startsWith('@/lib/migrations/') && only!.startsWith('src/migrations/')) continue
      offenders.push(`${specifier} → only ${only}`)
    }
    // Move it beside its consumer. A barrel that re-exports it counts as a
    // consumer — if the barrel is the *only* one, the export is dangling and
    // should go too.
    expect(offenders).toEqual([])
  })
})
