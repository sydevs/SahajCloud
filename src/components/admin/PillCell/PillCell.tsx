'use client'

import type { DefaultCellComponentProps, SelectFieldClient } from 'payload'

import { Pill } from '@payloadcms/ui'

import { SelectableCell } from '@/components/admin/helpers/drawerRowSelect'
import type { PillStyle } from '@/fields/pillCell'

/** `_status`'s colours. `changed` is the list view's own value: a published row with a newer draft. */
const DRAFT_STATUS_PILLS: Record<string, PillStyle> = {
  draft: 'light-gray',
  published: 'success',
  changed: 'warning',
}

type Props = DefaultCellComponentProps<SelectFieldClient> & {
  pills?: Record<string, PillStyle>
}

/** A select value as a coloured pill. `pillCell` (`@/fields/pillCell`) registers it. */
const PillCell: React.FC<Props> = ({
  cellData,
  collectionSlug,
  field,
  link,
  pills = DRAFT_STATUS_PILLS,
  rowData,
}) => {
  const value = typeof cellData === 'string' ? cellData : null
  const option = field.options?.find(
    (each) => (typeof each === 'object' ? each.value : each) === value,
  )
  // Payload resolves an option's translated label before it reaches the client.
  const label =
    typeof option === 'object' && typeof option.label === 'string' ? option.label : value

  return (
    <SelectableCell collectionSlug={collectionSlug} link={link} rowData={rowData}>
      {value ? (
        <Pill pillStyle={pills[value] ?? 'light-gray'} size="small">
          {label}
        </Pill>
      ) : (
        <span style={{ color: 'var(--theme-elevation-400)' }}>—</span>
      )}
    </SelectableCell>
  )
}

export default PillCell
