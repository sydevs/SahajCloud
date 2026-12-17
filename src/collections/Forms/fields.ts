import type { Field, TextField } from 'payload'

import { CONTACT_EMAIL } from '@/lib/contact'
import { managersOnlyFieldAccess } from '@/plugins/access'

/**
 * The `forms` field list, as `formOverrides.fields` hands it to us.
 *
 * **`emails` is stripped.** The plugin's `sendEmail` afterChange hook fires on
 * create, before anything screens the submission, and sends raw rather than
 * through this repo's branded templates. With no `emails` on a form there is
 * provably no message to send; all delivery belongs to the queue (#695 Phase 2).
 *
 * ⚠ Stripping the field does **not** disable the hook: `sendEmail` spreads
 * `data.submissionData` before it looks at `emails`, so a registration throws
 * first. `formsPlugin` (`src/plugins/formBuilder/index.ts`) removes it, and says why.
 */
export function formFields({ defaultFields }: { defaultFields: Field[] }): Field[] {
  const withoutEmails = defaultFields.filter(
    (field) => !('name' in field && field.name === 'emails'),
  )

  return [...withoutEmails.map(localizePerLanguage), actionTypeField, recipientField, clientField]
}

/**
 * Three plugin defaults store one value for every locale, so an admin editing one
 * in French replaced the English everyone else reads (#981). Not through the
 * plugin's `fields: { select: … }` option, which merges arrays by source, so
 * reaching `placeholder` through it means re-supplying the whole field list.
 */
function localizePerLanguage(field: Field): Field {
  // ⚠ **Copies, never mutates.** `generateFormCollection` puts the plugin's own
  // module-level block objects straight into `blocks`, and both the production
  // config and the test harness build from them.
  if (!('name' in field)) return field

  // ⚠ A plugin release that renamed one of these, or moved it into a `tabs` field,
  // would leave this a silent no-op; `tests/int/forms-action-type.int.spec.ts` pins
  // each one by writing French and reading English back.
  if (field.name === 'title' && field.type === 'text') return perLanguage(field)

  if (field.name === 'redirect' && field.type === 'group') {
    return { ...field, fields: localizeNamedText(field.fields, 'url') }
  }

  if (field.name === 'fields' && field.type === 'blocks') {
    return {
      ...field,
      blocks: field.blocks.map((block) =>
        block.slug === 'select'
          ? { ...block, fields: localizeNamedText(block.fields, 'placeholder') }
          : block,
      ),
    }
  }

  return field
}

/**
 * ⚠ **`required` comes off with the flag.** Payload validates a required localized
 * field against that locale's own value, so a save in a second locale is refused
 * unless the editor retypes it (#977, `src/collections/Lessons/AGENTS.md`).
 * `tests/int/atlas-report-issue-form.int.spec.ts` goes red if `required` returns.
 */
function perLanguage(field: TextField): TextField {
  return { ...field, localized: true, required: false }
}

/** Descends into wrapper fields, because `placeholder` sits inside a `row`. */
function localizeNamedText(fields: Field[], name: string): Field[] {
  return fields.map((field) => {
    if ('name' in field) {
      return field.name === name && field.type === 'text' ? perLanguage(field) : field
    }

    return 'fields' in field ? { ...field, fields: localizeNamedText(field.fields, name) } : field
  })
}

/**
 * What a submission against this form is. Drives the submission's `type`, the
 * per-type `beforeValidate` rules on `user-submissions`, and delivery.
 *
 * `registration` and `proposal` are deliberately absent: those rows carry an
 * `event` rather than a `form`, and nobody authors a form for them.
 */
const actionTypeField: Field = {
  name: 'actionType',
  type: 'select',
  required: true,
  defaultValue: 'contact',
  index: true,
  options: [
    { label: 'Contact message', value: 'contact' },
    { label: 'Mailing-list subscription', value: 'subscribe' },
  ],
  admin: {
    description:
      'Contact forms deliver the message to a recipient. Subscribe forms add the sender to a client’s mailing list.',
  },
}

/**
 * ⚠ **Defence in depth, not the boundary** — `managers` is restricted (#821), so
 * populate already refuses the related read and hands back a bare id. Keep the
 * lock anyway: `forms` carries the plugin's own `read: () => true`, which outranks
 * the generated access config (`docs/rules/access.md`), so a loosening lands here first.
 */
const recipientField: Field = {
  name: 'recipient',
  type: 'relationship',
  relationTo: 'managers',
  access: {
    read: managersOnlyFieldAccess,
    create: managersOnlyFieldAccess,
    update: managersOnlyFieldAccess,
  },
  admin: {
    condition: (_data, siblingData) => siblingData?.actionType === 'contact',
    description: `Who receives messages from this form. Leave blank to send to ${CONTACT_EMAIL}.`,
  },
}

/**
 * ⚠ A subscribe submission must name a list, and that requirement lives in
 * `validateFormAction`, **not** in `required: true` here: a required relationship
 * makes the column `NOT NULL`, and a migration adding one to a table with rows
 * aborts the boot migration wherever production data is cloned.
 */
const clientField: Field = {
  name: 'client',
  type: 'relationship',
  relationTo: 'clients',
  // ⚠ **The security boundary, not decoration.** `forms` keeps the plugin's own
  // `read: () => true`, which outranks the role table, so without this lock a read
  // at `depth >= 1` populates a whole `clients` document, plaintext `apiKey`
  // included (#822). `deliverSubscribe` reads the field with `overrideAccess: true`.
  access: {
    read: managersOnlyFieldAccess,
    create: managersOnlyFieldAccess,
    update: managersOnlyFieldAccess,
  },
  admin: {
    condition: (_data, siblingData) => siblingData?.actionType === 'subscribe',
    description: 'Whose mailing list a subscriber joins.',
  },
}
