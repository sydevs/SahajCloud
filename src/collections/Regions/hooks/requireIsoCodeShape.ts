import type { FieldHook } from 'payload'

import { ValidationError } from 'payload'

/** The code each level carries: a country's ISO 3166-1 alpha-2, a state's ISO 3166-2. */
const ISO_CODE = {
  country: { pattern: /^[A-Z]{2}$/, example: 'two letters, such as IN or FR' },
  region: {
    pattern: /^[A-Z]{2}-[A-Z0-9]{1,3}$/,
    example:
      'the country code, a hyphen, then one to three letters or digits, such as IN-MH or FR-IDF',
  },
} as const

const codeLevel = (level: unknown) =>
  level === 'country' || level === 'region' ? ISO_CODE[level] : null

/**
 * One ISO code of the shape `level` carries, trimmed and upper-case, or null for anything that is
 * not one, empty included, and for a level that carries none. A caller that must refuse a
 * malformed code tells those apart itself; `fillRegionPoint` drops whatever Mapbox sends that is
 * not a code.
 */
export const isoCodeOrNull = (value: unknown, level: unknown): string | null => {
  const shape = codeLevel(level)
  if (!shape || typeof value !== 'string') return null
  const code = value.trim().toUpperCase()
  return shape.pattern.test(code) ? code : null
}

/**
 * Stores a country's ISO 3166-1 alpha-2 code (`IN`) or a state's ISO 3166-2 code (`IN-MH`,
 * `FR-IDF`, `IT-62`), and refuses anything else, a code on a city or venue included. Empty is
 * stored as null, so the unique index holds any number of regions no code names.
 *
 * ⚠ **A hook, not `validate`.** The field is shown only on a country or state, and Payload skips
 * a validator under a false `admin.condition` — so on `validate` the refusal would miss every
 * `POST /api/regions` naming another level (#1329).
 */
export const requireIsoCodeShape: FieldHook = ({ data, originalDoc, req, value }) => {
  if (value == null || (typeof value === 'string' && !value.trim())) return null
  const level = data?.level ?? originalDoc?.level
  const code = isoCodeOrNull(value, level)
  if (code) return code
  const shape = codeLevel(level)
  throw new ValidationError(
    {
      collection: 'regions',
      errors: [
        {
          path: 'isoCode',
          message: shape
            ? `This level's ISO code is ${shape.example}.`
            : 'Only a country or a state has an ISO code.',
        },
      ],
    },
    req.t,
  )
}
