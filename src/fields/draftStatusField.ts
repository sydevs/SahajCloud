import type { Field, SelectField } from 'payload'

import { pillCell } from './pillCell'

/**
 * The `_status` Payload adds to a collection with drafts, declared to draw it as a pill. Payload
 * merges a declared field into its own, so the options and localization stay Payload's. The label
 * is restated: Payload labels a field that declares none after its name before it merges.
 *
 * ⚠ Never first: `seoPlugin` looks for the tabs at `fields[0]`.
 */
export function draftStatusField(admin: SelectField['admin'] = {}): Field {
  return {
    name: '_status',
    type: 'select',
    label: ({ t }) => t('version:status'),
    options: [],
    // `changed` is the list view's own value: a published row with a newer draft.
    admin: pillCell<'changed' | 'draft' | 'published'>(
      { draft: 'light-gray', published: 'success', changed: 'warning' },
      admin,
    ),
  }
}
