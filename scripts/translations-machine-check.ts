/**
 * What a machine file owes its schema, the work list for one that falls short, and the
 * registry that imports them all — the pure half of `pnpm translations:machine` and of
 * `tests/unit/machine-check.spec.ts`, so the CLI and CI cannot disagree.
 *
 * A file is complete when every declared key with English has a value, each value keeps its
 * English's placeholders, links, line breaks and glossary spellings, a `strict` limit holds,
 * a plural key carries every form the locale's grammar uses, and each source hash matches
 * today's English. A key the schema no longer declares is reported, so the file shrinks.
 */

import glossary from '@/lib/glossary/glossary.json' with { type: 'json' }
import { GLOSSARY, type GlossaryEntry } from '@/lib/glossary/spellings'
import { baseLanguage, type BaseLanguage, type LocaleCode } from '@/lib/locales'
import { escapeRegExp } from '@/lib/utilities/escapeRegExp'

import { canonicalText, isFilled, textHash, type TranslationLeaf } from '@/lib/translations/catalog'
import { type MachineFile, type MachineValue } from '@/lib/translations/machineFiles'
import {
  PLURAL_CATEGORIES,
  pluralCategoriesFor,
  type PluralCategory,
} from '@/lib/translations/pluralCategories'
import { markdownLinks } from '@/lib/translations/richText'

/**
 * A glossary term as the work list carries it. `rendering` and `style` are keyed by base
 * language, as `spellings` is, so a locale resolves through one `baseLanguage` call and
 * `pt-BR` reads `pt`. A regional or misspelled key reads as nothing at all here, silently —
 * `tests/unit/glossary.spec.ts` is what refuses one.
 */
interface Term {
  en: string
  note?: string
  rendering?: Partial<Record<BaseLanguage, string>>
}

export const TERMS = glossary.terms as Term[]
export const STYLE = glossary.style as Partial<Record<BaseLanguage | 'all', string>>

/** The text a leaf's machine values are translated from: its schema English, canonical. */
const sourceText = (leaf: TranslationLeaf) => canonicalText(leaf, leaf.english)

/** `%{name}` for i18next, and the app's own `{name}`. */
const PLACEHOLDER = /%?\{[^{}]+\}/g

function placeholders(text: string): Set<string> {
  return new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[0]))
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x))
}

function lineBreaks(text: string): number {
  return text.split('\n').length - 1
}

/**
 * The glossary spellings a locale must keep wherever its English uses them:
 * the proper names alone. A common noun in the list (`chakra`, `vibrations`)
 * is a transcription hint, and a translation inflects or spells it natively.
 */
function spellingsFor(locale: LocaleCode): GlossaryEntry[] {
  const language = baseLanguage(locale)
  return GLOSSARY.filter(
    (entry) => entry.language.includes(language) && /^\p{Lu}/u.test(entry.written),
  )
}

function checkText(
  english: string,
  value: unknown,
  leaf: TranslationLeaf,
  locale: LocaleCode,
  { countMayGo = false }: { countMayGo?: boolean } = {},
): string[] {
  if (!isFilled(value)) return ['is blank']
  const problems: string[] = []
  if (value !== value.trim() && english === english.trim()) {
    problems.push('has leading or trailing whitespace')
  }

  const expected = placeholders(english)
  const got = placeholders(value)
  if (countMayGo && !got.has('%{count}')) expected.delete('%{count}')
  if (!sameSet(expected, got)) {
    problems.push(
      `placeholders ${[...got].join(' ') || 'none'} ≠ English's ${[...expected].join(' ') || 'none'}`,
    )
  }

  if (lineBreaks(english) > 0 && lineBreaks(value) !== lineBreaks(english)) {
    problems.push(`has ${lineBreaks(value)} line breaks, English has ${lineBreaks(english)}`)
  }

  if (leaf.innerKey === null) {
    const want = markdownLinks(english).sort().join(' ')
    const have = markdownLinks(value).sort().join(' ')
    if (want !== have) problems.push(`links ${have || 'none'} ≠ English's ${want || 'none'}`)
  }

  if (leaf.strict && typeof leaf.maxLength === 'number' && [...value].length > leaf.maxLength) {
    problems.push(`is ${[...value].length} characters, over the strict limit of ${leaf.maxLength}`)
  }

  for (const { written } of spellingsFor(locale)) {
    // A whole word of the English, so "Ida" is not found inside "guidance".
    const named = new RegExp(`(?<!\\p{L})${escapeRegExp(written)}(?!\\p{L})`, 'u')
    if (named.test(english) && !value.toLowerCase().includes(written.toLowerCase())) {
      problems.push(`drops the glossary spelling "${written}"`)
    }
  }
  return problems
}

/** Everything wrong with one machine value, or `[]`. */
export function valueProblems(
  leaf: TranslationLeaf,
  locale: LocaleCode,
  value: MachineValue | undefined,
): string[] {
  const english = leaf.english
  if (english === undefined) return []
  if (value === undefined) return ['is missing']

  if (typeof english === 'string') {
    if (typeof value !== 'string') return ['should be a string']
    return checkText(english, value, leaf, locale)
  }

  if (typeof value !== 'object' || value === null) return ['should be an object of plural forms']
  const problems: string[] = []
  const reference = english.other ?? english.one ?? ''
  for (const category of pluralCategoriesFor(locale)) {
    const form = value[category]
    // `one` may name its number in words ("une classe"), so only `%{count}`
    // may go missing from a form.
    for (const problem of checkText(reference, form, leaf, locale, { countMayGo: true })) {
      problems.push(`form "${category}" ${problem}`)
    }
  }
  for (const category of Object.keys(value)) {
    if (!PLURAL_CATEGORIES.includes(category as PluralCategory)) {
      problems.push(`form "${category}" is not one storage holds`)
    }
  }
  return problems
}

export interface MachineProblem {
  path: string
  problem: string
}

/** Every reason a locale's file does not serve the schema as it stands. */
export function fileProblems(
  leaves: TranslationLeaf[],
  locale: LocaleCode,
  file: MachineFile | undefined,
): MachineProblem[] {
  if (!file) return [{ path: '*', problem: 'no machine file' }]
  const problems: MachineProblem[] = []
  const declared = new Set<string>()

  for (const leaf of leaves) {
    const source = sourceText(leaf)
    if (source === undefined) continue
    declared.add(leaf.path)
    for (const problem of valueProblems(leaf, locale, file.strings[leaf.path])) {
      problems.push({ path: leaf.path, problem })
    }
    if (leaf.path in file.strings && file.sources[leaf.path] !== textHash(source)) {
      problems.push({ path: leaf.path, problem: 'was translated from English that has changed' })
    }
  }

  for (const path of Object.keys(file.strings)) {
    if (!declared.has(path)) problems.push({ path, problem: 'is not declared by the schema' })
  }
  return problems
}

export interface TodoEntry {
  path: string
  reason: 'missing' | 'stale' | 'invalid'
  english: MachineValue
  description?: string
  maxLength?: number
  strict?: boolean
  /** Plural forms the answer must carry, for a plural key. */
  forms?: PluralCategory[]
  /** Markdown subset, for a richText key. */
  markdown?: true
  /** The current machine text, when it exists but no longer serves. */
  previous?: MachineValue
  problems?: string[]
  glossary?: { term: string; rendering?: string; note?: string }[]
}

/** The keys a translator has to (re)write for one locale, with what they need to know. */
export function todoEntries(
  leaves: TranslationLeaf[],
  locale: LocaleCode,
  file: MachineFile | undefined,
): TodoEntry[] {
  const language = baseLanguage(locale)
  const entries: TodoEntry[] = []

  for (const leaf of leaves) {
    const source = sourceText(leaf)
    if (source === undefined || leaf.english === undefined) continue
    const current = file?.strings[leaf.path]
    const problems = valueProblems(leaf, locale, current)
    const stale = current !== undefined && file?.sources[leaf.path] !== textHash(source)
    if (current !== undefined && problems.length === 0 && !stale) continue

    const reason = current === undefined ? 'missing' : stale ? 'stale' : 'invalid'
    const lower = source.toLowerCase()
    const terms = TERMS.filter((term) => lower.includes(term.en.toLowerCase())).map((term) => ({
      term: term.en,
      ...(term.rendering?.[language] ? { rendering: term.rendering[language] } : {}),
      ...(term.note ? { note: term.note } : {}),
    }))

    entries.push({
      path: leaf.path,
      reason,
      english: leaf.english,
      ...(leaf.description ? { description: leaf.description } : {}),
      ...(leaf.maxLength !== undefined ? { maxLength: leaf.maxLength } : {}),
      ...(leaf.strict ? { strict: true } : {}),
      ...(leaf.plural ? { forms: pluralCategoriesFor(locale) } : {}),
      ...(leaf.innerKey === null ? { markdown: true as const } : {}),
      ...(current !== undefined ? { previous: current } : {}),
      ...(reason === 'invalid' ? { problems } : {}),
      ...(terms.length > 0 ? { glossary: terms } : {}),
    })
  }
  return entries
}

/** The style notes a translator into `locale` follows. */
export function styleFor(locale: LocaleCode): string[] {
  return [STYLE.all, STYLE[baseLanguage(locale)]].filter((s): s is string => !!s)
}

/**
 * `file` with `done`'s values written in, each stamped with its English's hash,
 * and every key the schema no longer declares dropped. A value with a problem
 * is left out and reported, so one bad answer never lands.
 */
export function applyAnswers(
  leaves: TranslationLeaf[],
  locale: LocaleCode,
  file: MachineFile | undefined,
  done: Record<string, MachineValue>,
): { file: MachineFile; rejected: MachineProblem[] } {
  const declared = new Set(leaves.map((leaf) => leaf.path))
  const strings: Record<string, MachineValue> = {}
  const sources: Record<string, string> = {}
  const rejected: MachineProblem[] = []

  for (const leaf of leaves) {
    const source = sourceText(leaf)
    if (source === undefined) continue
    const answer = done[leaf.path]
    if (answer !== undefined) {
      const value =
        typeof answer === 'object' && answer !== null
          ? Object.fromEntries(
              PLURAL_CATEGORIES.filter((c) => answer[c] !== undefined).map((c) => [c, answer[c]]),
            )
          : answer
      const problems = valueProblems(leaf, locale, value)
      if (problems.length === 0) {
        strings[leaf.path] = value
        sources[leaf.path] = textHash(source)
        continue
      }
      for (const problem of problems) rejected.push({ path: leaf.path, problem })
    }
    // A renamed key keeps its old translation, and the hash of the English it
    // was made from: a rename that also reworded comes back as stale.
    const kept = file && leaf.path in file.strings ? leaf.path : leaf.renamedFrom
    if (file && kept !== undefined && kept in file.strings) {
      strings[leaf.path] = file.strings[kept] as MachineValue
      if (file.sources[kept]) sources[leaf.path] = file.sources[kept] as string
    }
  }

  for (const path of Object.keys(done)) {
    if (!declared.has(path)) rejected.push({ path, problem: 'is not declared by the schema' })
  }
  return { file: { strings, sources }, rejected }
}

function identifier(slug: string, locale: string): string {
  return `${slug}_${locale}`.replace(/[^A-Za-z0-9]+(.)?/g, (_, c: string | undefined) =>
    c ? c.toUpperCase() : '',
  )
}

/**
 * The source of `src/lib/translations/machine/index.ts`, which imports every machine file
 * statically so the server bundle carries them — a file read off disk at
 * runtime would need its own `next.config.ts` trace entry.
 */
export function registrySource(files: { slug: string; locale: string }[]): string {
  // In path order, which is the order the lint's `import/order` wants.
  const imports = files
    .map(({ slug, locale }) => ({
      path: `./${slug}/${locale}.json`,
      name: identifier(slug, locale),
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map(({ path, name }) => `import ${name} from '${path}' with { type: 'json' }`)
  const slugs = [...new Set(files.map((f) => f.slug))]
  const body = slugs.map((slug) => {
    const entries = files
      .filter((f) => f.slug === slug)
      .map(({ locale }) => `    '${locale}': ${identifier(slug, locale)} as MachineFile,`)
    return `  '${slug}': {\n${entries.join('\n')}\n  },`
  })
  return [
    '// Generated by `pnpm translations:machine` — do not edit by hand.',
    '',
    "import type { MachineFile } from '../machineFiles'",
    '',
    ...imports,
    ...(imports.length > 0 ? [''] : []),
    'export const MACHINE_FILES: Record<string, Record<string, MachineFile>> = {',
    ...body,
    '}',
    '',
  ].join('\n')
}
