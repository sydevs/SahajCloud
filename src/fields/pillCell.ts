import type { PillProps } from '@payloadcms/ui/elements/Pill'
import type { Field, SelectField } from 'payload'

export type PillStyle = NonNullable<PillProps['pillStyle']>

/**
 * A select field's `admin`, drawn in lists as one coloured pill per value.
 *
 * Name the field's value union, so a value added later without a colour fails to compile.
 */
export function pillCell<Value extends string>(pills: Record<Value, PillStyle>) {
  return { components: { Cell: '@/components/admin/PillCell' }, custom: { pills } }
}

/**
 * The `_status` Payload generates for a drafts collection, with `admin` laid over it. Payload
 * merges a declared field into its own, so the options and localization stay Payload's. The label
 * is restated: Payload labels a field that declares none after its name before it merges.
 *
 * ⚠ Declare it last: a plugin that reads `fields[0]` for the tabs (`seoPlugin`) must still find them.
 */
export function publishStatusField(admin: SelectField['admin']): Field {
  return {
    name: '_status',
    type: 'select',
    label: ({ t }) => t('version:status'),
    options: [],
    admin,
  }
}

/** `_status` as a pill. `changed` is the list view's own: a published row with a newer draft. */
export const publishStatusPill = (): Field =>
  publishStatusField(
    pillCell<'changed' | 'draft' | 'published'>({
      draft: 'light-gray',
      published: 'success',
      changed: 'warning',
    }),
  )
