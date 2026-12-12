/**
 * The `spellings` half of `glossary.json`, typed: the one list that decides how
 * a Sahaja Yoga word is spelled. The transcription pass applies it
 * (`@/collections/Transcripts/glossary`) and the machine translator's check
 * holds translations to the proper names in it
 * (`scripts/translations-machine-check.ts`), so a spelling settled once is kept in
 * both.
 *
 * What earns an entry, and why an entry names languages rather than one, is
 * with the pass that applies it.
 */

import type { BaseLanguage } from '@/lib/locales'

import glossaryData from './glossary.json' with { type: 'json' }

export type GlossaryEntry = { heard: string; written: string; language: BaseLanguage[] }

export const GLOSSARY = glossaryData.spellings as GlossaryEntry[]
