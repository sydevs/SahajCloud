import type { CollectionBeforeValidateHook, FlattenedField } from 'payload'

import { APIError } from 'payload'

/**
 * Gate the `proposed` patch at intake. `proposed` is applied verbatim to Events
 * on Accept, so an ungated public POST would be a write to Events with a
 * manager's authority behind it. Both rules below are derived from the live
 * Events config rather than from a restated allowlist.
 */

/**
 * Manager-editable on an Event, but never proposable by the public. These carry
 * no `readOnly`, because a manager edits them freely, so the field config cannot
 * spot them: what they share is deciding something *about* an event rather than
 * describing it, and a submitter is only ever describing one.
 */
const PRIVILEGED_FIELDS = new Set([
  // Ownership and lifecycle, which would otherwise let a submitter forge a
  // listing's history. `region` is a column on the submission itself —
  // screening resolves it, the reviewer may correct it — so it is not part of
  // the patch either.
  'manager',
  'region',
  '_status',
  'id',
  'deletedAt',
  'createdAt',
  'updatedAt',
  // Registration is the event's data-collection surface, and every field in it
  // is a redirect waiting to happen: `registrationMode: 'external'` with
  // `externalRegistrationUrl` sends every would-be registrant to a site of the
  // submitter's choosing, and `registrationQuestions` decides what they are asked.
  'registrationMode',
  'externalRegistrationUrl',
  'registrationLimit',
  'registrationQuestions',
  // An upload relationship to a shared collection, so a submitter could dress
  // their listing in another event's photographs. Attachments are a separate
  // ticket (#627); until then the answer is no.
  'images',
])

/**
 * Field names a submission may legitimately propose, from the Events config.
 *
 * A key that is not one would sit in the column looking meaningful and silently
 * do nothing on Accept. A system-managed or privileged one is worse: a
 * submission setting `verificationStage: 'verified'` or `manager` would let an
 * anonymous visitor mint a verified, adopted listing.
 *
 * An integration test pins this against the real config, so a new privileged
 * Events field fails that test until it is named in `PRIVILEGED_FIELDS`.
 */
export function proposableEventFields(fields: FlattenedField[]): Set<string> {
  const names = new Set<string>()
  for (const field of fields) {
    if (!('name' in field) || typeof field.name !== 'string') continue
    if (PRIVILEGED_FIELDS.has(field.name)) continue
    // A join has no column of its own — it is a view onto another collection,
    // so there is nothing here for a patch to write.
    if (field.type === 'join') continue
    // System-written: Events already declares these read-only in the admin.
    if (field.admin?.readOnly) continue
    names.add(field.name)
  }
  return names
}

/**
 * Structural only. Per-value validation (formats, required, conditionals) is
 * left to `payload.create/update` on Events at Accept, where it runs with full
 * sibling context and surfaces as a `ValidationError` to the reviewing manager.
 * A partial copy here would reject submissions Events itself would accept.
 */
export const validateProposal: CollectionBeforeValidateHook = ({ data, req }) => {
  const proposed = data?.proposed
  if (proposed == null) return data

  if (typeof proposed !== 'object' || Array.isArray(proposed)) {
    throw new APIError('`proposed` must be an object of Events fields.', 400, undefined, true)
  }

  const eventFields = req.payload.collections?.events?.config?.flattenedFields
  // No Events config to check against (a bare test harness) — let Accept be the
  // gate rather than refusing every submission.
  if (!eventFields) return data

  const allowed = proposableEventFields(eventFields)
  const rejected = Object.keys(proposed as Record<string, unknown>).filter(
    (key) => !allowed.has(key),
  )

  if (rejected.length > 0) {
    throw new APIError(
      `Not a proposable event field: ${rejected.sort().join(', ')}.`,
      400,
      { code: 'proposed_field_invalid', fields: rejected },
      true,
    )
  }

  return data
}
