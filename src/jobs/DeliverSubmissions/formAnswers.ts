import { parseOptIn, readSubmissionValue } from '@/collections/UserSubmissions/submissionData'
import type { UserMessageRow } from '@/emails/UserMessageEmail'
import type { Form } from '@/payload-types'

/**
 * Shape a contact submission's stored answers into the rows the email renders, reading the
 * authored form for the questions — a textarea not named `message` once sent an empty body.
 *
 * Here, not in `src/lib/`, because delivery is its only consumer
 * (`tests/unit/lib-boundary.spec.ts`); it moves once intake's scan classifier shares the walk.
 */

/** A block that asks a question. Every one but `message`, which has no `name`. */
type NamedFormField = Extract<NonNullable<Form['fields']>[number], { name: string }>

/** One block's answer as display text, or `''` to drop the row. */
function formatBlockAnswer(block: NamedFormField, raw: string): string {
  const value = raw.trim()
  if (value === '') return ''

  // A `select` stores the chosen option's `value`, which is operator-authored and may be
  // a slug. The fallback covers an option deleted after the answer was stored.
  if (block.blockType === 'select') {
    return block.options?.find((option) => option.value === value)?.label ?? value
  }

  // A `checkbox` arrives as the string `'true'` or `'false'`, never a boolean, because
  // `checkSubmissionData` refuses a non-string value. `No` is rendered rather than
  // dropped: an unticked consent box is an answer.
  if (block.blockType === 'checkbox') return parseOptIn(value) ? 'Yes' : 'No'

  return value
}

/**
 * The submission's answers, in the order the author placed the questions.
 *
 * A row is labelled by the block's `label` — localized by the forms plugin, so
 * the caller's read decides which language the recipient reads — falling back
 * to its `name` where the author left the label empty. An answer that is absent
 * or blank contributes no row.
 *
 * A `message` block contributes nothing: it is static Lexical prose carrying no
 * `name`, so no stored pair can match it. A field *named* `message` is an
 * ordinary question and renders like any other.
 */
export function buildFormAnswers(
  fields: Form['fields'],
  submissionData: unknown,
): UserMessageRow[] {
  if (!Array.isArray(fields)) return []

  const answers: UserMessageRow[] = []

  for (const block of fields) {
    if (!('name' in block)) continue

    const raw = readSubmissionValue(submissionData, block.name)
    if (raw == null) continue

    const value = formatBlockAnswer(block, raw)
    if (value === '') continue

    // ⚠ **Every value here is submitter-chosen text that reaches a renderer.** A client
    // write is URL-scanned at intake, a manager-written row is not, so the template
    // renders each value as an escaped React child and never as an anchor
    // (`URL_EXEMPT_KEYS`).
    answers.push({ label: block.label?.trim() || block.name, value })
  }

  return answers
}
