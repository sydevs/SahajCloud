import type { CollectionBeforeValidateHook } from 'payload'

import { ValidationError } from 'payload'

import { CLIENT_CONTEXT_KEYS } from '@/lib/submissions/clientContext'
import type { Form } from '@/payload-types'

/** The plugin's field blocks that can hold an email address a person types. */
const EMAIL_BLOCKS = ['email'] as const

/** The plugin's field blocks that can hold a message body a person types. */
const MESSAGE_BLOCKS = ['textarea', 'text'] as const

/**
 * What each action needs from the authored field list, what the form's own
 * configuration must carry, and which field names are not the author's to use.
 *
 * Per-action, so none of it can live on a field: `required: true` on `client` would
 * demand one from a contact form too, and no `validate` on the `fields` blocks
 * array can see `actionType`.
 *
 * **At save time, not submit time.** A subscribe form with no email field, or a
 * contact form with no message body, collects nothing and fails on every
 * submission unseen. The save is the only moment its author is present.
 */
export const validateFormAction: CollectionBeforeValidateHook<Form> = ({
  data,
  operation,
  originalDoc,
}) => {
  if (!data) return data

  // ⚠ **On update, `data` is already merged with the stored document**, so it holds
  // every field's effective value whether the patch named it or not. Read `data`
  // alone: `data.client ?? originalDoc?.client` is a second merge, which reads an
  // explicitly cleared relationship as the old value. `'fields' in data` is always true.
  const actionType = data.actionType
  const fields = data.fields
  const client = data.client

  // ⚠ **Only a save that changes what this rule governs is judged by it.** Every
  // form predating `actionType` back-fills to `contact`, and a legacy one may hold
  // no message field — so judging every save would refuse a coordinator renaming
  // such a form, and leave the row unsaveable in the admin for good.
  if (operation === 'update' && originalDoc) {
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
    if (
      same(actionType, originalDoc.actionType) &&
      same(fields, originalDoc.fields) &&
      same(client, originalDoc.client)
    ) {
      return data
    }
  }

  if (!actionType) return data

  // Which blocks the author placed, as a set — the only thing this rule reads
  // off the field list.
  const present = new Set<string>(
    Array.isArray(fields) ? fields.map((block) => block.blockType) : [],
  )
  const errors: { message: string; path: string }[] = []

  const hasEmail = EMAIL_BLOCKS.some((type) => present.has(type))
  const hasMessage = MESSAGE_BLOCKS.some((type) => present.has(type))

  const missing: string[] = []
  if (!hasEmail) missing.push('an Email field')
  if (actionType === 'contact' && !hasMessage) missing.push('a Text or Textarea field')

  if (missing.length > 0) {
    errors.push({
      path: 'fields',
      message:
        `A ${actionType} form needs ${missing.join(' and ')}. ` +
        'The Message block is static text an author writes, not an input a visitor fills.',
    })
  }

  // An answer stored under one of these names is overwritten by the client's own
  // context, and the author is the only person who could notice.
  // ⚠ Not every `BASE_SUBMISSION_KEYS` entry — reserving `name` or `message`
  // would make the production Contact Form unsaveable.
  const reserved: readonly string[] = CLIENT_CONTEXT_KEYS
  const colliding = (fields ?? [])
    .filter((block) => 'name' in block && reserved.includes(block.name))
    .map((block) => `\`${(block as { name: string }).name}\``)

  if (colliding.length > 0) {
    errors.push({
      path: 'fields',
      message:
        `A field cannot be named ${colliding.join(', ')} — the submitting client writes those ` +
        'keys for itself, so the answer would be overwritten. Rename the field.',
    })
  }

  if (actionType === 'subscribe' && !client) {
    errors.push({
      path: 'client',
      message: 'A subscribe form needs a client, whose mailing list the subscriber joins.',
    })
  }

  if (errors.length > 0) {
    throw new ValidationError({ collection: 'forms', errors })
  }

  return data
}
