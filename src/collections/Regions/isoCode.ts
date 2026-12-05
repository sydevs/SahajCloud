/**
 * A state's ISO 3166-2 code (`IN-MH`, `FR-IDF`, `IT-62`), the key its outline is joined on in
 * Natural Earth (`scripts/import-region-shapes.ts`). Stored upper-case, and empty as null, so the
 * unique index holds any number of states no code names.
 */
export const normaliseIsoCode = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() || null : value

const ISO_3166_2 = /^[A-Z]{2}-[A-Z0-9]{1,3}$/

export const isoCodeProblem = (value: unknown): string | null =>
  value == null || (typeof value === 'string' && ISO_3166_2.test(value))
    ? null
    : 'An ISO 3166-2 code is the country code, a hyphen, then one to three letters or digits, such as IN-MH or FR-IDF.'
