#!/usr/bin/env node
/**
 * Write and check the machine translations each translations global serves
 * under its editors' overrides (`src/lib/translations/AGENTS.md`).
 *
 * The translating is an agent's: this script says what is owed and refuses
 * what does not fit. Touches no database — commit what it writes.
 *
 *   todo   [--global <slug>] [--locale <code>] [--out <dir>]
 *          One `<slug>.<locale>.todo.json` per file that falls short: every key
 *          to (re)translate, with its English, its limits, the plural forms the
 *          locale needs and the glossary terms it uses.
 *   apply  <done.json>…
 *          Each `{ global, locale, strings: { <path>: <value> } }` is checked
 *          and written into `src/lib/translations/machine/<slug>/<locale>.json`;
 *          a value that fails is reported and left out.
 *   check  Every file against its schema, and the registry against the files.
 *          Exit 1 on any problem — the same rule as the unit check.
 *   prune  Drop every key a schema no longer declares, from every file.
 *
 * Usage: pnpm translations:machine <command> …
 */
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { getLocaleLabel, type LocaleCode } from '@/lib/locales'
import { collectTranslationLeaves, type TranslationLeaf } from '@/lib/translations/catalog'
import { applyAnswers, fileProblems, styleFor, todoEntries } from '@/lib/translations/machineCheck'
import {
  machineLocales,
  registrySource,
  TRANSLATIONS_SLUGS,
  type MachineFile,
  type MachineValue,
  type TranslationsSlug,
} from '@/lib/translations/machineFiles'

import { TRANSLATIONS_TARGETS } from '../src/globals'

const MACHINE_DIR = path.resolve(import.meta.dirname, '../src/lib/translations/machine')

function leavesOf(slug: TranslationsSlug): TranslationLeaf[] {
  const target = TRANSLATIONS_TARGETS.find((t) => t.slug === slug)
  if (!target) throw new Error(`No translations global "${slug}"`)
  return collectTranslationLeaves(target.schema)
}

function filePath(slug: string, locale: string): string {
  return path.join(MACHINE_DIR, slug, `${locale}.json`)
}

async function readMachineFile(slug: string, locale: string): Promise<MachineFile | undefined> {
  const file = filePath(slug, locale)
  if (!existsSync(file)) return undefined
  return JSON.parse(await readFile(file, 'utf8')) as MachineFile
}

/** Written whole or not at all: another run may be importing the registry meanwhile. */
async function writeAtomically(file: string, content: string): Promise<void> {
  const temporary = `${file}.${process.pid}.tmp`
  await writeFile(temporary, content)
  await rename(temporary, file)
}

async function writeMachineFile(slug: string, locale: string, file: MachineFile): Promise<void> {
  await mkdir(path.dirname(filePath(slug, locale)), { recursive: true })
  await writeAtomically(filePath(slug, locale), `${JSON.stringify(file, null, 2)}\n`)
}

/** Every `<slug>/<locale>.json` on disk, in a stable order. */
async function filesOnDisk(): Promise<{ slug: string; locale: string }[]> {
  const out: { slug: string; locale: string }[] = []
  for (const slug of TRANSLATIONS_SLUGS) {
    const dir = path.join(MACHINE_DIR, slug)
    if (!existsSync(dir)) continue
    for (const name of (await readdir(dir)).sort()) {
      if (name.endsWith('.json')) out.push({ slug, locale: name.slice(0, -'.json'.length) })
    }
  }
  return out
}

async function writeRegistry(): Promise<void> {
  await writeAtomically(path.join(MACHINE_DIR, 'index.ts'), registrySource(await filesOnDisk()))
}

function pairs(global?: string, locale?: string): { slug: TranslationsSlug; locale: LocaleCode }[] {
  return TRANSLATIONS_SLUGS.filter((slug) => !global || slug === global).flatMap((slug) =>
    machineLocales()
      .filter((code) => !locale || code === locale)
      .map((code) => ({ slug, locale: code })),
  )
}

async function todo(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: { global: { type: 'string' }, locale: { type: 'string' }, out: { type: 'string' } },
  })
  const out = path.resolve(values.out ?? path.join(tmpdir(), 'translations-todo'))
  await mkdir(out, { recursive: true })
  let total = 0
  for (const { slug, locale } of pairs(values.global, values.locale)) {
    const entries = todoEntries(leavesOf(slug), locale, await readMachineFile(slug, locale))
    if (entries.length === 0) continue
    total += entries.length
    const file = path.join(out, `${slug}.${locale}.todo.json`)
    const body = {
      global: slug,
      locale,
      language: getLocaleLabel(locale),
      style: styleFor(locale),
      entries,
    }
    await writeFile(file, `${JSON.stringify(body, null, 2)}\n`)
    console.log(`${String(entries.length).padStart(4)}  ${file}`)
  }
  console.log(total === 0 ? 'Every machine file is complete.' : `${total} keys to translate.`)
}

interface Done {
  global: TranslationsSlug
  locale: LocaleCode
  strings: Record<string, MachineValue>
}

async function apply(files: string[]): Promise<void> {
  let failed = false
  for (const file of files) {
    const done = JSON.parse(await readFile(file, 'utf8')) as Done
    if (!TRANSLATIONS_SLUGS.includes(done.global) || !machineLocales().includes(done.locale)) {
      console.error(`${file}: "${done.global}" / "${done.locale}" is not a machine file`)
      failed = true
      continue
    }
    const { file: next, rejected } = applyAnswers(
      leavesOf(done.global),
      done.locale,
      await readMachineFile(done.global, done.locale),
      done.strings ?? {},
    )
    await writeMachineFile(done.global, done.locale, next)
    const accepted =
      Object.keys(done.strings ?? {}).length - new Set(rejected.map((r) => r.path)).size
    console.log(`${done.global}/${done.locale}: ${accepted} written`)
    for (const { path: key, problem } of rejected) console.error(`  ✗ ${key} ${problem}`)
    if (rejected.length > 0) failed = true
  }
  await writeRegistry()
  if (failed) process.exitCode = 1
}

async function check(): Promise<void> {
  let problems = 0
  for (const { slug, locale } of pairs()) {
    for (const { path: key, problem } of fileProblems(
      leavesOf(slug),
      locale,
      await readMachineFile(slug, locale),
    )) {
      console.error(`${slug}/${locale} ${key} ${problem}`)
      problems++
    }
  }
  const registry = path.join(MACHINE_DIR, 'index.ts')
  const expected = registrySource(await filesOnDisk())
  if (!existsSync(registry) || (await readFile(registry, 'utf8')) !== expected) {
    console.error('src/lib/translations/machine/index.ts is out of date: run `prune`')
    problems++
  }
  console.log(problems === 0 ? 'Every machine file is complete.' : `${problems} problems.`)
  if (problems > 0) process.exitCode = 1
}

async function prune(): Promise<void> {
  for (const { slug, locale } of await filesOnDisk()) {
    if (!TRANSLATIONS_SLUGS.includes(slug as TranslationsSlug)) continue
    const current = await readMachineFile(slug, locale)
    const { file } = applyAnswers(
      leavesOf(slug as TranslationsSlug),
      locale as LocaleCode,
      current,
      {},
    )
    await writeMachineFile(slug, locale, file)
  }
  await writeRegistry()
}

const [command, ...rest] = process.argv.slice(2)
const commands: Record<string, (args: string[]) => Promise<void>> = {
  todo,
  apply,
  check: () => check(),
  prune: () => prune(),
}
const run = command ? commands[command] : undefined
if (!run) {
  console.error('Usage: pnpm translations:machine <todo|apply|check|prune> …')
  process.exit(2)
}
await run(rest)
