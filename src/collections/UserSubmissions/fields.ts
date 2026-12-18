import type {
  ArrayField,
  Field,
  FieldAccess,
  RelationshipField,
  RelationshipFieldSingleValidation,
  Validate,
} from 'payload'

import { relationship as relationshipValidation } from 'payload/shared'
import { z } from 'zod'

import type { PillCellProps } from '@/components/admin/PillCell'
import { logField } from '@/fields'
import { jsonField } from '@/fields/jsonField'
import { previewTargetField } from '@/fields/previewTargetField'
import { stateMachineField } from '@/fields/stateMachineField'
import type { UserSubmission } from '@/payload-types'
import { asTrustedReq } from '@/plugins/usage/hooks'

import { computePreviewEvent, computeProposedChanges } from './hooks/computeReviewFields'
import { SUBMISSION_MACHINE } from './machine'
import { STATUS_LABELS } from './statuses'

/**
 * What a submission *is*. Every access rule, policy branch and retention window keys on this.
 *
 * `contact` and `subscribe` come from an authored `forms` document. `registration` and
 * `proposal` name an `event` instead — nobody authors a form for them.
 *
 * The list is the runtime value `typeField` builds its select from, so the column is
 * generated *from* it. Read the union back off `UserSubmission['type']` at a call site,
 * never restated (`src/types/AGENTS.md`): an option added here with no `TYPE_LABELS` or
 * `TYPE_SUBMISSION_KEYS` entry is then a compile error rather than an `undefined`.
 */
export const SUBMISSION_TYPES = ['contact', 'subscribe', 'registration', 'proposal'] as const

/** The types that must carry a `form`. The other two carry an `event`. */
export const FORM_BACKED_TYPES: readonly UserSubmission['type'][] = ['contact', 'subscribe']

/** What each type is called wherever an admin meets it. */
export const TYPE_LABELS: Record<UserSubmission['type'], string> = {
  contact: 'Contact Message',
  subscribe: 'Subscription',
  registration: 'Registration',
  proposal: 'Event Proposal',
}

/**
 * System/workflow fields must never be set by the submitting client: the built-in create
 * endpoint would otherwise let a forged body skip screening (`status: 'accepted'`),
 * attribute a submission to another service (`client`), or mint an identifier of its
 * choosing (`uuid`). Admins do not hand-edit them either, so both grants are closed.
 */
const systemFieldAccess: { create: FieldAccess; update: FieldAccess } = {
  create: ({ req }) => req.user?.collection !== 'clients',
  update: ({ req }) => req.user?.collection !== 'clients',
}

/**
 * ⚠ **A virtual review projection must also be unreadable by a client.** A field
 * `afterRead` runs on the response of a **create**, with no `findMany` argument, so the
 * projections' own guard never fires and `admin.hidden` strips nothing: a client key could
 * POST a `proposal` naming any event id and read that event back out of the 201 body.
 */
// That read is past the published-only access filter, which applies on `read` alone, past
// the trash filter, project visibility and the client `select` requirement — `eventField` has
// no `filterOptions`, and Payload's relationship validator checks the id's shape alone. `read`
// is denied rather than the hooks gated on type: the hooks run for all four intakes.
const reviewProjectionAccess: { read: FieldAccess } = {
  read: ({ req }) => req.user?.collection !== 'clients',
}

/**
 * Who sent it, through what, about what — `type`, `user`, `client`, `form` and
 * `event` as one block at the top of the sidebar, each document a link that
 * opens it in a drawer. The five fields themselves sit under System, where
 * they keep their list columns and their form-state values.
 */
const submissionSummaryField: Field = {
  name: 'submissionSummary',
  label: 'Context',
  type: 'ui',
  admin: {
    position: 'sidebar',
    components: { Field: '@/components/admin/SubmissionReview/SubmissionSummary' },
  },
}

/**
 * The `user-submissions` field list, as `formSubmissionOverrides.fields` hands it to us.
 *
 * The plugin contributes two fields and we keep both: `submissionData` (the
 * `[{ field, value }]` pairs) and `form`. Everything else is a real column, and the split
 * is the whole design — **`submissionData` is client-writable as one blob**, so field-level
 * access cannot protect anything inside it, and Payload cannot pair `field`/`value`
 * conditions on one array element. Nothing queryable, unique, relational or system-gated
 * may live there; what is left is bounded by `submissionData.ts` instead.
 */
export function userSubmissionFields({ defaultFields }: { defaultFields: Field[] }): Field[] {
  const plugin = defaultFields.map(perTypeForm).map(readOnlySubmissionData)
  const form = plugin.find((field) => 'name' in field && field.name === 'form')

  // Sidebar fields (the summary, then the activity log) take their order from here too.
  return [
    screeningResultField,
    proposedChangesField,
    submissionSummaryField,
    startingAtField,
    ...plugin.filter((field) => field !== form),
    senderEmailField,
    unsubscribedAtField,
    eventFeedbackField,
    previewEventField,
    proposalPreviewTargetField,
    closedPreviewTargetField,
    managerField,
    regionField,
    activityLogField,
    systemGroup(form),
  ]
}

/** A proposal that has not yet been accepted, i.e. one still naming no event. */
const unresolvedProposal = (data?: { event?: unknown; type?: unknown }): boolean =>
  data?.type === 'proposal' && !data?.event

/** A Mapbox feature id: base64url-ish, so no dot, slash or space can reach a reviewer as a link. */
const MAPBOX_FEATURE_ID = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9_=-]+$/)

/** What this submission is. Every access rule and policy branch keys on it. */
const typeField: Field = {
  name: 'type',
  type: 'select',
  required: true,
  defaultValue: 'contact',
  index: true,
  options: SUBMISSION_TYPES.map((value) => ({ label: TYPE_LABELS[value], value })),
  enumName: 'enum_user_submissions_type',
  // Settable on create — it is how a caller chooses the intake — and immutable after.
  // `admin.readOnly` is the admin UI only, and a manager holds `update`. Every access rule
  // and retention window keys on this column: `managerSubmissionScope` narrows a manager's
  // reads by it. A system writer needing to change it passes `overrideAccess`.
  access: { update: () => false },
  admin: { readOnly: true },
}

/**
 * ⚠ **The admin title is composed from submitter text.** A contact subject joins the form's
 * title with the sender's own `subject` pair (`composeSubject`,
 * `hooks/prepareUserSubmission.ts`), so unreviewed text reaches an admin's list view. It is
 * bounded rather than trusted — URL-scanned, capped, truncated to 300 — never safe as markup.
 */
const subjectField: Field = {
  name: 'subject',
  type: 'text',
  maxLength: 300,
  access: systemFieldAccess,
  admin: { readOnly: true, description: 'Composed when the submission arrives.' },
}

/**
 * When a submission must name a form: the two form-backed types, minus the one exemption.
 * A subscribe row spawned by a registration opt-in has none — its target list resolves from
 * the event's region at delivery, and it carries the registration's `event` instead
 * (`hooks/spawnSubscribeFromRegistration.ts`). Contact never qualifies: no form, nowhere to go.
 */
function needsForm(data?: { event?: unknown; type?: unknown }): boolean {
  const type = data?.type
  if (typeof type !== 'string') return false
  if (!(FORM_BACKED_TYPES as readonly string[]).includes(type)) return false
  return !(type === 'subscribe' && data?.event != null)
}

/**
 * Turn the plugin's unconditionally-required `form` relationship into a per-type one, with
 * `required` plus `admin.condition` rather than a hand-written branch. Only the API path
 * matters: this collection exists for public intake, and nothing arrives through the admin
 * form.
 */
function perTypeForm(field: Field): Field {
  if (!('name' in field) || field.name !== 'form' || field.type !== 'relationship') return field

  // Both validators are composed with, never replaced — supplying one replaces whatever was
  // there (`src/collections/AGENTS.md`). Payload's own relationship validation is what reads
  // `required`, and the plugin's is a `findByID` proving the form exists.
  const formExists = field.validate as Validate | undefined

  const validate: RelationshipFieldSingleValidation = async (value, options) => {
    const shape = await relationshipValidation(value, options)
    if (shape !== true) return shape

    // ⚠ **The plugin's `findByID` passes no `select`**, which for an API client trips the
    // select-required client gate (`src/plugins/usage/hooks.ts`). The plugin catches that 400
    // and reports the form missing, so every atlas issue report was refused as `System > Form`
    // invalid. `asTrustedReq` is the opt-out for an internal read forwarding the caller's `req`.
    return formExists ? formExists(value, { ...options, req: asTrustedReq(options.req) }) : true
  }

  // `RelationshipField['validate']` is a union of the hasMany and single
  // signatures, and a function assignable to one is assignable to neither as
  // written. The cast picks the single form, which is what this field is.
  return {
    ...field,
    // A `required` field carrying a condition is not made `NOT NULL`
    // (`@payloadcms/drizzle/dist/schema/traverseFields.js`), so the column stays nullable for
    // the two types that never have a form and this needs no migration. What `required`
    // cannot state is the prohibition, which `eventField` asserts instead.
    required: true,
    index: true,
    validate,
    // Fixed at create: the type's rules were judged against this form.
    access: { ...field.access, update: () => false },
    admin: {
      ...field.admin,
      // Evaluated server-side, not only in the browser:
      // `payload/dist/fields/hooks/beforeChange/promise.js` sets `skipValidationFromHere =
      // skipValidation || !passesCondition`, so a false condition skips `required` on a REST or
      // Local write too. `type` is back-filled by then, so a partial update is judged on the row.
      condition: (data) => needsForm(data),
      readOnly: true,
    },
  } as RelationshipField
}

/**
 * The person, upserted from the posted `senderEmail` for **every** type. It grants nothing;
 * it is what makes a sender's history one history across all four intakes, and the only
 * stored record of who sent the row. ⚠ **A Registrant with submissions cannot be deleted**
 * (`refuseDeletingSender`): the column is `ON DELETE SET NULL`, so one would anonymise it.
 */
const userField: Field = {
  name: 'user',
  label: 'Submitted By',
  type: 'relationship',
  relationTo: 'users',
  index: true,
  access: systemFieldAccess,
  admin: { readOnly: true },
}

/**
 * The sender's address: an **input** on create and the user's email on read, never a column
 * of its own. Both frontends post it, so the create contract keeps it;
 * `prepareUserSubmission` turns it into `user`, and `virtual: 'user.email'` reads it back
 * from there — at any depth, in a `select` or a `where`.
 */
// ⚠ **It resolves under the reader's access.** A client cannot read `users`, so on a
// client's create the value is absent from the response *and from every `afterChange` hook's
// `doc`* — a hook needing the address reads the user itself. No manager role reads `users`
// either (#1068), so only an admin's read carries it.
const senderEmailField: Field = {
  name: 'senderEmail',
  type: 'email',
  virtual: 'user.email',
  // An admin save posts the form's copy back; the column it would land in no
  // longer exists, but refusing it keeps an update from looking like it moved
  // the sender.
  access: { update: () => false },
  admin: { hidden: true },
}

/**
 * The plugin's `[{ field, value }]` answers, frozen once received. Read-only at the API as
 * well as in the form: nothing re-validates the blob after create, so an editable copy is an
 * unbounded, unchecked write. A system writer passes `overrideAccess`. The client-context
 * keys render separately, under System (`submissionContextField`).
 */
function readOnlySubmissionData(field: Field): Field {
  if (!('name' in field) || field.name !== 'submissionData') return field

  const base = field as ArrayField

  return {
    ...base,
    label: 'Submission',
    access: { ...base.access, update: () => false },
    admin: {
      ...base.admin,
      readOnly: true,
      components: {
        Field: { path: SUBMISSION_DATA_TABLE, serverProps: { part: 'answers' } },
      },
    },
  }
}

const SUBMISSION_DATA_TABLE = '@/components/admin/SubmissionReview/SubmissionData'

/** The `submissionData` keys a client writes about itself, rather than answers. */
const submissionContextField: Field = {
  name: 'submissionContext',
  // Not "Context": that is the sidebar summary of who sent this and through what.
  label: 'Request Details',
  type: 'ui',
  admin: {
    components: {
      Field: { path: SUBMISSION_DATA_TABLE, serverProps: { part: 'context' } },
    },
  },
}

/**
 * One status vocabulary for every type. `SUBMISSION_STATUSES` says what each
 * means, and `SUBMISSION_MACHINE` who may move between them.
 *
 * Under System: the banner on `screeningResult` is where a reader meets it. The
 * review buttons read it from form state, which a collapsed group keeps.
 */
const statusField: Field = stateMachineField(SUBMISSION_MACHINE, {
  labels: STATUS_LABELS,
  index: true,
  enumName: 'enum_user_submissions_status',
  admin: {
    components: {
      // Coloured by whether anyone must act. The Registrations view, for managers, colours by
      // its filters.
      Cell: {
        path: '@/components/admin/PillCell',
        clientProps: {
          pills: {
            pending: 'warning',
            accepted: 'success',
            rejected: 'light-gray',
            spam: 'light-gray',
            confirmed_spam: 'light-gray',
            failed: 'error',
          },
        } satisfies PillCellProps<UserSubmission['status']>,
      },
    },
  },
  access: systemFieldAccess,
})

/**
 * Whether a row has an event to show: always for a registration or a proposal, and for a
 * subscribe row only when a registration opt-in spawned it. ⚠ **This is also when
 * `eventPlacement` runs**, because a false condition skips validation — narrowing `subscribe`
 * skips it only where the value is empty, which the validator passes anyway.
 */
function showsEvent(data?: { event?: unknown; type?: unknown }): boolean {
  if (data?.type === 'registration' || data?.type === 'proposal') return true
  return data?.type === 'subscribe' && data?.event != null
}

/**
 * The other half of the form/event split — the half no condition can carry: a false
 * `admin.condition` skips validation rather than refusing a value, so a registration POSTing
 * a `form` would be stored unchallenged. Payload's own relationship validation is composed
 * rather than replaced, so a malformed `event` still answers 400 (`src/collections/AGENTS.md`).
 */
const eventPlacement: RelationshipFieldSingleValidation = async (value, options) => {
  const shape = await relationshipValidation(value, options)
  if (shape !== true) return shape

  const data = options?.data as { form?: unknown; type?: UserSubmission['type'] } | undefined
  const type = data?.type

  if (type != null && !FORM_BACKED_TYPES.includes(type) && data?.form != null) {
    return `A ${type} submission names an event, not a form.`
  }

  return true
}

/**
 * The event a registration attends, or a proposal targets. **Nullable for those two as well,
 * and deliberately not `required`**: a proposal for a brand-new event has no target yet,
 * which is the whole point of the type, and a registration may be recorded before its
 * occurrence is resolved. Indexed because three queries select on it.
 */
const eventField: Field = {
  name: 'event',
  type: 'relationship',
  relationTo: 'events',
  index: true,
  validate: eventPlacement,
  // Set at create, or by an accept (`applyReview`, with `overrideAccess`).
  access: { update: () => false },
  admin: {
    // ⚠ **The condition is `showsEvent`, and never `… && !data?.form`.** A form clause would
    // switch `eventPlacement` off for precisely the rows it judges — one naming both a form
    // and an event — and a skipped validator refuses nothing.
    condition: showsEvent,
    readOnly: true,
    description:
      'The event this registration attends, this proposal targets, or this subscription came from.',
  },
} as RelationshipField

/**
 * When the registrant is attending.
 *
 * A real timezone-aware date rather than a `submissionData` pair: type fidelity
 * does not survive a textarea, and both the reminder job and the admin read it.
 */
const startingAtField: Field = {
  name: 'startingAt',
  type: 'date',
  timezone: true,
  // The registrant's own choice, posted at create.
  access: { update: () => false },
  admin: {
    condition: (data) => data?.type === 'registration',
    readOnly: true,
    date: { pickerAppearance: 'dayAndTime' },
    description: 'Which occurrence the registrant is attending.',
  },
}

/**
 * When the registrant turned off reminders: the reminder sweep's filter, written by the
 * unsubscribe token flow. Hidden, like `followUpSentAt` — a reader learns of it from the
 * activity log entry the same write records, and the column exists only because nothing can
 * `where` on a JSON log cheaply. Named generically so a subscribe unsubscribe can reuse it.
 */
const unsubscribedAtField: Field = {
  name: 'unsubscribedAt',
  type: 'date',
  index: true,
  access: systemFieldAccess,
  admin: { hidden: true },
}

/**
 * The registrant's confirm/deny verdict on an unverified event. System-gated: its only
 * writer is the CMS-hosted `/registrations/feedback` page, which records a vote on an
 * explicit button press behind a signed token. A mutating GET link would be auto-followed by
 * email security scanners, which is why that page exists at all.
 */
const eventFeedbackField: Field = {
  name: 'eventFeedback',
  type: 'select',
  options: [
    { label: 'Confirmed', value: 'confirmed' },
    { label: 'Denied', value: 'denied' },
  ],
  enumName: 'enum_user_submissions_event_feedback',
  // The registrant's vote and nobody else's: the feedback page writes it with
  // `overrideAccess`, so no admin edit can stand in for one.
  access: { create: systemFieldAccess.create, update: () => false },
  admin: {
    condition: (data) => data?.type === 'registration',
    readOnly: true,
    description: 'Registrant’s verdict on an unverified event, from the link in their email.',
  },
}

/**
 * The `proposed` column: a nested Events field patch (an address group, a schedule), which
 * is why it is a column and not a `submissionData` pair. **Deliberately open**: the keys it
 * may carry are derived from the live Events config (`proposableEventFields`), and a copy of
 * that list here would go stale. The key gate stays in `validateProposal`, a hook.
 */
const proposedField: Field = jsonField({
  name: 'proposed',
  schemaTitle: 'SubmissionProposal',
  // A custom `validate` would **replace** the built-in validator that runs this schema
  // (`src/collections/AGENTS.md`), so the key gate is a hook instead. `z.looseObject` emits
  // `additionalProperties: {}`: no single value type describes a nested patch. `.meta` carries
  // a bound Zod has no method for — nothing legitimate approaches 60.
  schema: z.looseObject({}).meta({ maxProperties: 60 }),
  admin: {
    condition: (data) => data?.type === 'proposal',
    readOnly: true,
    // Under System: Proposed Changes is what a reviewer reads. This stays as
    // the record of exactly what was sent, which the diff cannot be — it drops
    // values equal to the event's, and once accepted it diffs against the event
    // this patch already changed.
    description: 'The proposed Events field patch, exactly as submitted.',
  },
})

/**
 * The whole review: what would change, field by field. Virtual — it is a
 * projection of `proposed` over a target event that can move underneath the
 * submission, so a stored copy would go stale the moment a manager edited that
 * event.
 */
const proposedChangesField: Field = {
  name: 'proposedChanges',
  type: 'json',
  virtual: true,
  label: 'Proposed Changes',
  access: reviewProjectionAccess,
  admin: {
    condition: (data) => data?.type === 'proposal',
    readOnly: true,
    components: { Field: '@/components/admin/SubmissionReview/SubmissionChanges' },
  },
  hooks: { afterRead: [computeProposedChanges] },
}

/**
 * The merged event, carried into the live-preview iframe via form state —
 * which is the whole of its job, so it renders as nothing at all.
 * `admin.hidden` puts it in the form without putting it on the page (a
 * `HiddenField`), so the value still reaches the iframe.
 */
const previewEventField: Field = {
  name: 'previewEvent',
  type: 'json',
  virtual: true,
  access: reviewProjectionAccess,
  admin: { readOnly: true, hidden: true },
  hooks: { afterRead: [computePreviewEvent] },
}

const proposalPreviewTarget = previewTargetField({ autoOpen: true }, 'proposal__preview_target')

/**
 * Opens the Live Preview panel on arrival, for the one intake whose preview renders
 * something. `admin.openByDefault` is a value, not a function, so it is collection-wide and
 * would greet a contact row with the `not-reviewable` page; a false `admin.condition` returns
 * before the component reaches form state (`fieldSchemasToFormState/addFieldStatePromise.js`).
 */
const proposalPreviewTargetField: Field = {
  ...proposalPreviewTarget,
  admin: {
    ...proposalPreviewTarget.admin,
    condition: (data) => data?.type === 'proposal',
  },
}

const closedPreviewTarget = previewTargetField({ autoClose: true }, 'other__preview_target')

/**
 * The inverse, for the other three intakes: closes the panel on arrival. Their preview has
 * nothing to show, and Payload keeps one open/closed preference for the whole collection, so
 * a panel a reviewer left open on a proposal would otherwise greet the next contact message.
 * Not mounted before `type` is known (the create form), where neither applies.
 */
const closedPreviewTargetField: Field = {
  ...closedPreviewTarget,
  admin: {
    ...closedPreviewTarget.admin,
    condition: (data) => typeof data?.type === 'string' && data.type !== 'proposal',
  },
}

/**
 * Optional adoption, in the same act as accepting: a created event with a manager is
 * verified on the spot (`newEventDefaults`), and without one it goes on the map unverified.
 * New events only — an update proposal's target already has whatever manager it has, and
 * reassigning it is the Event's own business.
 */
const managerField: Field = {
  name: 'manager',
  type: 'relationship',
  relationTo: 'managers',
  access: systemFieldAccess,
  admin: {
    condition: unresolvedProposal,
    description:
      'Optional. The manager who will look after this event. Assign one to publish it as verified; leave blank and it goes on the map as unverified until a manager takes it on.',
  },
}

/**
 * Intake resolves it from `location` (`resolveProposalRegion`), but it can come back empty
 * and Accept refuses a new-event proposal without one — so the fix has to be reachable here.
 * No `filterOptions`, deliberately: Payload validates one with a find forwarding the caller's
 * `req`, and a client `req` trips the select-required gate, so every public create would 400.
 */
const regionField: Field = {
  name: 'region',
  type: 'relationship',
  relationTo: 'regions',
  access: systemFieldAccess,
  admin: {
    condition: unresolvedProposal,
    description:
      'The city or venue this event belongs to. Matched from the visitor’s location — correct it here if it came back empty or wrong.',
  },
}

/**
 * Why a submission was refused, or `ok`. One reason — the first check that hit.
 *
 * The wording stays out of it: the notes are composed by the job, which knows the domain.
 *
 * A runtime list as well as the schema's enum, because the verdict is read back out of a
 * JSON column — a value outside this list means the column holds something this code did
 * not write. Read the **type** off `SubmissionScreeningResult['verdict']` in
 * `@/payload-types`, which this list generates; there is no alias to import
 * (`src/types/AGENTS.md`).
 */
export const SUBMISSION_VERDICTS = [
  'ok',
  'blocked_sender',
  'disposable_email',
  'invalid_email',
  'no_mx_records',
  'repeat_sender',
  'duplicate_body',
  'content_rejected',
] as const

/**
 * **Which** check refused this row, and what to tell a manager about it. Written by the
 * screening job alone. ⚠ **Whether the machine refused it is `status: 'spam'`, not this
 * column.** That is what abuse counting selects — an indexed column a query can reach, where
 * a JSON path is not a cheap predicate. This column is the reason alongside it.
 */
const screeningResultField: Field = jsonField({
  name: 'screeningResult',
  label: 'Screening',
  schemaTitle: 'SubmissionScreeningResult',
  // Closed (`z.strictObject`) because only the screening job writes here, and `verdict` /
  // `screenedAt` are required for the same reason: no row was written under an earlier shape.
  // `.describe()`, not a `//` comment: it becomes JSDoc on the generated type.
  schema: z.strictObject({
    verdict: z
      .enum(SUBMISSION_VERDICTS)
      .describe('`ok`, or the first check that refused this submission.'),
    notes: z
      .array(z.string())
      .describe(
        'Everything an admin needs, as complete sentences: what happened and what follows from it. An accepted submission normally has none.',
      )
      .optional(),
    diagnostic: z
      .string()
      .describe(
        'A technical detail kept for triage and NOT rendered — an inconclusive MX lookup, or a transport’s own error string.',
      )
      .optional(),
    screenedAt: z.string().describe('When screening reached this verdict (ISO 8601).'),
  }),
  access: systemFieldAccess,
  admin: {
    readOnly: true,
    // The banner IS the row's review state, so the component is mounted on the
    // data it renders rather than on a `ui` field — it reads its own value
    // instead of reaching across form state.
    components: { Field: '@/components/admin/SubmissionReview/SubmissionStatus' },
  },
})

/**
 * Everything recorded about this submission. Promoted to every type here: the
 * three collections being replaced logged ad hoc, or not at all.
 */
const activityLogBase = logField({
  description: 'Everything recorded about this submission — screening, delivery, decisions.',
  columns: [
    { key: 'activity', label: 'Event' },
    { key: 'sentTo', label: 'Sent to' },
  ],
})

const activityLogField: Field = {
  ...activityLogBase,
  admin: { ...activityLogBase.admin, position: 'sidebar' },
} as Field

/**
 * The columns a reader needs only when something has gone wrong — and the raw
 * fields the status banner and the Context summary present. An unnamed
 * collapsible adds no data path, so moving a field in here is display only.
 */
const systemGroup = (form: Field | undefined): Field => ({
  label: 'System',
  type: 'collapsible',
  admin: { initCollapsed: true },
  fields: [
    // Only the document title reads it, and that is the header already.
    subjectField,
    typeField,
    statusField,
    userField,
    {
      // Which service relayed this, taken from the authenticated key and never
      // from the body — it brands the emails sent about the submission, so a
      // caller able to set it could attribute its rows to another service.
      name: 'client',
      label: 'Submitted Via',
      type: 'relationship',
      relationTo: 'clients',
      index: true,
      access: systemFieldAccess,
      admin: { readOnly: true },
    },
    ...(form ? [form] : []),
    eventField,
    {
      // The stable public identifier, issued at create and returned to the
      // caller. `unique` already creates the index.
      name: 'uuid',
      label: 'Identifier',
      type: 'text',
      unique: true,
      access: systemFieldAccess,
      admin: { readOnly: true },
    },
    submissionContextField,
    {
      // The layers above where the visitor placed a new event (#1021): what the Events address
      // group cannot carry. The address's own id rides in `proposed.address.mapboxId`; an
      // online class names its city here as `placeId`. Ids, not names — a forged value can
      // misroute a submission, but never carry text a reviewer reads.
      ...jsonField({
        name: 'location',
        schemaTitle: 'SubmissionLocation',
        // ⚠ **The client owes a permanent Geocoding v6 lookup for these.** They are stored
        // here, and Mapbox's terms allow storing a geocode only when it was asked for as
        // permanent — the rule `src/lib/mapbox/geocoder.ts` keeps for the ids this repo
        // resolves itself (#893). v6 holds no POI layer, so a venue matches its address's id.
        schema: z.strictObject({
          placeId: MAPBOX_FEATURE_ID.optional().describe(
            'The `place` layer — the city. An online class’s city goes here.',
          ),
          regionId: MAPBOX_FEATURE_ID.optional().describe('The `region` layer — the state.'),
          countryId: MAPBOX_FEATURE_ID.optional().describe('The `country` layer.'),
        }),
        admin: {
          condition: unresolvedProposal,
          readOnly: true,
          description: 'Where the visitor placed the event, as Mapbox feature ids.',
        },
      }),
    },
    proposedField,
    {
      /**
       * Who reviews this proposal: the deepest region intake matched — a venue, a city, or the
       * state or country above a city the atlas does not hold yet. ⚠ **Not the region an
       * accepted event is created in** (`region`), which must be a city or venue and is the
       * reviewer's to correct; `submissionRoutingRegionId` is the one reader that orders them.
       */
      name: 'routingRegion',
      type: 'relationship',
      relationTo: 'regions',
      // ⚠ **A real indexed column, because the access layer queries it.**
      // `managerSubmissionScope` narrows a region manager's read to their owned subtree, and
      // `createJSONQuery` inlines one OR'd sibling per value — a country manager owning ~1,000
      // regions sent ~3,000 unindexable predicates and the read became a seq scan (#1068).
      index: true,
      access: systemFieldAccess,
      admin: {
        condition: (data) => data?.type === 'proposal',
        readOnly: true,
        description: 'The region whose manager reviews this — matched from the location.',
      },
    },
    {
      // The follow-up sweep's query filter. `activityLog` records *that* it was
      // sent, but nothing can `where` on a JSON column cheaply, so the scan
      // still needs a real dated column. Record and filter are different jobs.
      name: 'followUpSentAt',
      type: 'date',
      access: systemFieldAccess,
      admin: { hidden: true },
    },
  ],
})
