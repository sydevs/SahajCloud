'use client'

import type { DefaultCellComponentProps, SelectFieldClient } from 'payload'

import { Pill } from '@payloadcms/ui'

import { SelectableCell } from '@/components/admin/helpers/drawerRowSelect'
import type { PillStyle } from '@/fields/pillCell'

import styles from './PillCell.module.css'

/** A select value as a coloured pill. `pillCell` (`@/fields/pillCell`) sets the colours. */
const PillCell: React.FC<DefaultCellComponentProps<SelectFieldClient>> = ({
  cellData,
  collectionSlug,
  field,
  link,
  rowData,
}) => {
  const value = typeof cellData === 'string' ? cellData : null
  const option = field.options?.find(
    (each) => (typeof each === 'object' ? each.value : each) === value,
  )
  // Payload resolves an option's translated label before it reaches the client.
  const label =
    typeof option === 'object' && typeof option.label === 'string' ? option.label : value
  const pills = field.admin?.custom?.pills as Record<string, PillStyle> | undefined

  return (
    <SelectableCell collectionSlug={collectionSlug} link={link} rowData={rowData}>
      {value ? (
        <Pill className={styles.pill} pillStyle={pills?.[value] ?? 'light-gray'} size="small">
          {label}
        </Pill>
      ) : (
        <span style={{ color: 'var(--theme-elevation-400)' }}>—</span>
      )}
    </SelectableCell>
  )
}

export default PillCell
