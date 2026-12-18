import type { SubmissionProblem } from '../submissionData'
import type { CollectionBeforeValidateHook } from 'payload'

import { randomUUID } from 'node:crypto'

import { APIError } from 'payload'

import { upsertUserByEmail } from '@/lib/users/upsertUserByEmail'
import { relationId } from '@/lib/utilities/relationId'
import type { Form, UserSubmission } from '@/payload-types'

import { FORM_BACKED_TYPES, SUBMISSION_TYPES, TYPE_LABELS } from '../fields'
import { authoredBlocks, checkSubmissionData, readSubmissionValue } from '../submissionData'

/** Said when an address has no usable local part (`"..."@example.org`). */
const FALLBACK_NAME = 'Submitter'

/** How long a composed `subject` may be. Matches the column's `maxLength`. */
const MAX_SUBJECT = 300

/**
 * beforeValidate (create): everything the request itself knows, plus the two
 * things that need the database.
 *
 * **beforeValidate, not beforeChange.** The allowed-key check has to refuse a
 * bad blob with a 400 *at the collection*, and the per-type `form` validator
 * has to see a settled `type`. The write-guard plugin prepends its own
 * `beforeValidate`, so the captcha and URL scan are already behind us here.
 */
export const prepareUserSubmission: CollectionBeforeValidateHook = async ({
  data,
  operation,
  req,
}) => {
  if (!data) return data
  // ⚠ **Create only, so every bound here is a create-time bound.** The key
  // allow-list, the URL scan and the length caps do not run on an update, so
  // `submissionData` is unbounded from the moment the row exists. No client
  // holds update; a manager editing a row is trusted rather than checked.
  if (operation !== 'create') return data

  // Checked, not cast: this hook runs before Payload validates the select's
  // options, so an unrecognised string spreads `undefined` from
  // `TYPE_SUBMISSION_KEYS[type]` and 500s where the caller should have had a
  // 400 naming the field. An omitted `type` has taken its default by now.
  const raw: unknown = data.type
  if (typeof raw !== 'string' || !SUBMISSION_TYPES.includes(raw as UserSubmission['type'])) {
    // A non-string is named by kind, not echoed: an object or array has no size cap.
    const got = Array.isArray(raw) ? 'array' : raw === null ? 'null' : typeof raw
    throw new APIError(
      typeof raw === 'string'
        ? `\`${raw}\` is not a submission type.`
        : `\`type\` must be a string, got ${got}.`,
      400,
      { code: 'submission_data_invalid' },
      true,
    )
  }
  const type = raw as UserSubmission['type']
  const fromClient = req.user?.collection === 'clients'

  // The form is the authority on what a submission against it *is*. `type`
  // arrives in the body and every per-type rule keys on it, so a row calling
  // itself a `contact` against a subscribe form is judged by the wrong rules
  // throughout. Refused rather than corrected, which would hide a caller's bug.
  const form = FORM_BACKED_TYPES.includes(type) ? await loadForm(req, data.form) : null

  if (form?.actionType != null && form.actionType !== type) {
    throw new APIError(
      `This form accepts ${form.actionType} submissions, not ${type}.`,
      400,
      { code: 'submission_type_mismatch' },
      true,
    )
  }

  // The blob is client-writable as one value, so nothing inside it is protected
  // by field access: this is the key allow-list, the length caps and the content
  // checks in one pass. The content half is client-only (a manager pasting a link
  // into a triage note is not spam), and no policy path spells it (`policies.ts`).
  const problems = checkSubmissionData(data.submissionData, {
    type,
    formFields: authoredBlocks(form),
    checkContent: fromClient,
  })
  if (problems.length > 0) refuse(problems)

  const senderEmail = typeof data.senderEmail === 'string' ? data.senderEmail.trim() : ''

  // An anonymous submission is allowed — `senderEmail` is optional — and simply
  // carries no user. It is still screened, by the checks that need no identity.
  // Upserted for every type, so one sender's history is one history across all
  // four intakes — what `Users.submissions` joins on.
  const user = senderEmail
    ? await upsertUserByEmail({
        req,
        name: readSubmissionValue(data.submissionData, 'name') || displayNameFor(senderEmail),
        email: senderEmail,
      })
    : null

  return {
    ...data,
    type,
    // Always a list, never absent. The plugin's own `sendEmail` afterChange
    // spreads this value unconditionally, so `undefined` makes it throw on
    // every form-less submission — a logged error per registration, for a
    // feature that is switched off.
    submissionData: Array.isArray(data.submissionData) ? data.submissionData : [],
    // Issued here for every type: `uuid` is `required` with no column default,
    // so any writer that forgets it is refused.
    uuid: typeof data.uuid === 'string' && data.uuid ? data.uuid : randomUUID(),
    // Composed, never taken from the body: it names the row in the admin list,
    // and a submitter titling their own row would put unreviewed text there.
    subject: await composeSubject({ data, req, type }),
    ...(user != null ? { user } : {}),
    // From the authenticated key, never the body: it brands the emails sent
    // about the submission, so a caller able to set it could attribute its rows
    // to another service.
    ...(fromClient && req.user?.id != null ? { client: req.user.id } : {}),
    // Belt-and-braces with the field-level access lockdown.
    ...(fromClient ? { status: 'pending' } : {}),
  }
}

/**
 * Load the form a submission names, once: what it says the submission *is*, and
 * which fields its author declared. Read without forwarding `req` — a form is
 * committed state, and a nested read joining the caller's transaction takes the
 * whole create down with it when it goes wrong (`src/collections/AGENTS.md`).
 */
async function loadForm(
  req: Parameters<CollectionBeforeValidateHook>[0]['req'],
  form: unknown,
): Promise<Form | null> {
  const formId = relationId(form)
  if (formId == null) return null

  // `disableErrors` returns null for a form that does not exist, the
  // relationship validator's business rather than this hook's. No `.catch`
  // beyond it on purpose: the fallback is an empty allow-list, so a transient
  // database error would refuse a valid submission and blame the integrator.
  return (await req.payload.findByID({
    collection: 'forms',
    id: formId,
    depth: 0,
    overrideAccess: true,
    disableErrors: true,
  })) as Form | null
}

/**
 * Raise the schema's verdict as the 400 a client reads. **A malformed blob
 * outranks its content**: every shape problem is reported at once, since the
 * caller can fix the keys in one round and a refused key's value was never meant
 * to be judged. A content refusal is one field's answer, with a code to key on.
 */
function refuse(problems: SubmissionProblem[]): never {
  const shape = problems.filter((problem) => problem.code === 'submission_data_invalid')
  if (shape.length > 0) {
    // `APIError`, not `ValidationError`: Payload composes a ValidationError's
    // message from the field paths and buries the per-error text, so the
    // offending key — the one thing an integrator can act on — never reaches
    // the body they read. Same envelope the write guard raises.
    throw new APIError(
      shape.map((problem) => problem.message).join(' '),
      400,
      { code: 'submission_data_invalid' },
      true,
    )
  }

  const [content] = problems
  throw new APIError(
    content!.message,
    content!.status,
    { code: content!.code, field: content!.field },
    true,
  )
}

/**
 * The admin title, per type. The reads drop `req` for the same reason `loadForm`
 * does, and fall back to the type's label rather than throwing — a title is not
 * worth failing a submission over.
 */
async function composeSubject({
  data,
  req,
  type,
}: {
  data: Record<string, unknown>
  req: Parameters<CollectionBeforeValidateHook>[0]['req']
  type: UserSubmission['type']
}): Promise<string> {
  const sender = typeof data.senderEmail === 'string' ? data.senderEmail.trim() : ''

  if (type === 'subscribe') return truncate(sender || TYPE_LABELS.subscribe)

  if (type === 'contact') {
    const formTitle = await titleOf(req, 'forms', data.form)
    const written = readSubmissionValue(data.submissionData, 'subject')
    const parts = [formTitle, written].filter(Boolean)
    return truncate(parts.length ? parts.join(': ') : TYPE_LABELS.contact)
  }

  const eventTitle = await titleOf(req, 'events', data.event)
  if (type === 'registration') return truncate(eventTitle || TYPE_LABELS.registration)

  // A proposal for a brand-new event has no target to name, so it says so.
  return truncate(eventTitle ? `Update: ${eventTitle}` : 'New event proposal')
}

/**
 * One document's title, for the subject line. ⚠ **An event's title is only read
 * when the event is published.** `event` is client-writable and this read
 * elevates, so without the check a create-only client could name any event id and
 * read out draft and soft-deleted titles through the response's `subject`.
 */
async function titleOf(
  req: Parameters<CollectionBeforeValidateHook>[0]['req'],
  collection: 'forms' | 'events',
  value: unknown,
): Promise<string> {
  const id = relationId(value)
  if (id == null) return ''

  const doc = await req.payload.findByID({
    collection,
    id,
    depth: 0,
    select: collection === 'events' ? { title: true, _status: true } : { title: true },
    overrideAccess: true,
    disableErrors: true,
  })

  if (!doc) return ''
  // `forms` needs no such check: a form is publicly readable by design.
  if (collection === 'events' && (doc as { _status?: string })._status !== 'published') return ''

  return typeof doc.title === 'string' ? doc.title.trim() : ''
}

function truncate(value: string): string {
  return value.length > MAX_SUBJECT ? value.slice(0, MAX_SUBJECT) : value
}

/**
 * A display name for the `users` row when the submission carried none. **Dots
 * and underscores become spaces** because the write-guard's `users` policy
 * URL-scans `name`, and its bare-domain pattern matches a `word.tld` local part
 * — so `foo.com@example.org` would be refused "Links are not allowed in name".
 */
function displayNameFor(email: string): string {
  const localPart = email.split('@')[0] ?? ''
  const name = localPart.replace(/[._]+/g, ' ').trim()
  return name || FALLBACK_NAME
}
