import type { FieldHook } from 'payload'

import { ValidationError } from 'payload'

const ISO_3166_2 = /^[A-Z]{2}-[A-Z0-9]{1,3}$/

/**
 * Stores a state's ISO 3166-2 code (`IN-MH`, `FR-IDF`, `IT-62`) upper-case, refuses anything that
 * is not one, and stores empty as null so the unique index holds every state no code names. The
 * code is the key a state's outline is joined on in Natural Earth (`scripts/import-region-shapes.ts`).
 *
 * ⚠ **A hook, not `validate`.** The field is shown only at `level: 'region'`, and Payload skips a
 * validator under a false `admin.condition` — so on `validate` the refusal would miss every
 * `POST /api/regions` naming another level, leaving any string in the column the importer joins
 * on (#1329).
 */
export const requireIsoCodeShape: FieldHook = ({ req, value }) => {
  if (value == null) return null
  if (typeof value === 'string') {
    const code = value.trim().toUpperCase()
    if (!code) return null
    if (ISO_3166_2.test(code)) return code
  }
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
