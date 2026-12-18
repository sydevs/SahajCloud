import type { PillProps } from '@payloadcms/ui/elements/Pill'
import type { SelectField } from 'payload'

export type PillStyle = NonNullable<PillProps['pillStyle']>

/**
 * A select field's `admin`, drawn in lists as one coloured pill per value: `admin` with the cell
 * and its colours merged in.
 *
 * Name the field's value union, so a value added later without a colour fails to compile.
 */
export function pillCell<Value extends string>(
  pills: Record<Value, PillStyle>,
  admin: NonNullable<SelectField['admin']> = {},
) {
  return {
    ...admin,
    components: { ...admin.components, Cell: '@/components/admin/PillCell' },
    custom: { ...admin.custom, pills },
  }
}
