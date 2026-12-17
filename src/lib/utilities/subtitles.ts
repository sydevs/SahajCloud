import { z } from 'zod'

/**
 * Parser for subtitle payloads arriving from **outside** the CMS — cues an
 * importer reads off a third-party response, before anything is written. Payload
 * validates the stored column itself, so this is no second gate on writes. One
 * cue literal in two modes, pinned as a pair by `tests/unit/subtitles.spec.ts`.
 */
/**
 * The one cue shape for every timed phrase this app stores. The two readers
 * below keep it open; `transcripts` closes it, because that column
 * has a single internal writer and no row written under an earlier shape.
 */
export const subtitleCue = {
  content: z.string(),
  startTimeMs: z.number(),
  endTimeMs: z.number(),
  durationMs: z.number().optional(),
}

/** Strips an unknown key, which is what a parser of foreign data should do. */
export const subtitlesZodSchema = z.array(z.object(subtitleCue))

export type Subtitles = z.infer<typeof subtitlesZodSchema>

/**
 * The shape every `subtitles` column declares, passed to `jsonField` as
 * `Subtitles`. Declaring it makes Payload BOTH generate the TypeScript type AND
 * validate on write with Ajv, which compiles through `new Function()` — refused
 * by a Cloudflare Workers isolate, fine on Railway/Node (#317). Empty values
 * pass either way (`payload/dist/fields/validations.js`).
 *
 * `looseObject`, not `object`: closing the shape would make a cue written under
 * an earlier one fail every later save of its document, including one that never
 * touched the subtitles.
 */
export const subtitlesSchema = z.array(z.looseObject(subtitleCue))
