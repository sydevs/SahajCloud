/**
 * `glossary.json`, typed — all three of its halves, so the file has one typed owner.
 * `spellings` is the one list that decides how a Sahaja Yoga word is spelled: the
 * transcription pass applies it (`@/collections/Transcripts/glossary`) and the machine
 * translator's check holds translations to the proper names in it
 * (`scripts/translations-machine-check.ts`), so a spelling settled once is kept in both.
 * `terms` and `style` are the machine translator's alone, and nothing enforces them.
 *
 * What earns an entry, and why an entry names languages rather than one, is
 * with the pass that applies it.
 */

import type { BaseLanguage } from '@/lib/locales'

import glossaryData from './glossary.json' with { type: 'json' }

export type GlossaryEntry = { heard: string; written: string; language: BaseLanguage[] }

/**
 * A glossary term as the machine translator's work list carries it. `rendering` is keyed by
 * base language, as `spellings` and `style` are, so a locale resolves through one
 * `baseLanguage` call and `pt-BR` reads `pt`. A regional or misspelled key reads as no
 * rendering at all, silently — `tests/unit/glossary.spec.ts` is what refuses one.
 */
export type GlossaryTerm = {
  en: string
  note?: string
  rendering?: Partial<Record<BaseLanguage, string>>
}

export const GLOSSARY = glossaryData.spellings as GlossaryEntry[]

export const TERMS = glossaryData.terms as GlossaryTerm[]

/** `all` is a note every language takes, beside each language's own. */
export const STYLE = glossaryData.style as Partial<Record<BaseLanguage | 'all', string>>
