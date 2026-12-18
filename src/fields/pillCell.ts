import type { PillProps } from '@payloadcms/ui/elements/Pill'

export type PillStyle = NonNullable<PillProps['pillStyle']>

export const PILL_CELL = '@/components/admin/PillCell'

/**
 * A select's list `Cell`, drawn as one coloured pill per value. With no colours it draws
 * `_status`'s.
 *
 * Name the field's value union, so a value added later without a colour fails to compile.
 */
export function pillCell<Value extends string>(pills?: Record<Value, PillStyle>) {
  return { path: PILL_CELL, clientProps: { pills } }
}
