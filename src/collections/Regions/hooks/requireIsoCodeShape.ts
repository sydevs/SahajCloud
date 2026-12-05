import type { FieldHook } from 'payload'

import { ValidationError } from 'payload'

const ISO_3166_2 = /^[A-Z]{2}-[A-Z0-9]{1,3}$/

/**
 * One ISO 3166-2 code as the column holds it — trimmed and upper-case — or null for anything that
 * is not one, empty included. A caller that must refuse a malformed code tells those two apart
 * itself; `fillRegionPoint` drops whatever Mapbox sends that is not a code.
 */
export const isoCodeOrNull = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const code = value.trim().toUpperCase()
  return ISO_3166_2.test(code) ? code : null
}

/**
 * Stores a state's ISO 3166-2 code (`IN-MH`, `FR-IDF`, `IT-62`), refuses anything that is not
 * one, and stores empty as null so the unique index holds every state no code names. The code is
 * the key a state's outline is joined on in Natural Earth (#1357).
 *
 * ⚠ **A hook, not `validate`.** The field is shown only at `level: 'region'`, and Payload skips a
 * validator under a false `admin.condition` — so on `validate` the refusal would miss every
 * `POST /api/regions` naming another level, leaving any string in the column the importer joins
 * on (#1329).
 */
export const requireIsoCodeShape: FieldHook = ({ req, value }) => {
  const code = isoCodeOrNull(value)
  if (code) return code
  if (value == null || (typeof value === 'string' && !value.trim())) return null
  throw new ValidationError(
    {
      collection: 'regions',
      errors: [
        {
          path: 'isoCode',
          message:
            'An ISO 3166-2 code is the country code, a hyphen, then one to three letters or digits, such as IN-MH or FR-IDF.',
        },
      ],
    },
    req.t,
  )
}
