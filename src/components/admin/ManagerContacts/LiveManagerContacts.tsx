'use client'

import { useFormFields } from '@payloadcms/ui'

import { type ManagerContactTableRow, ManagerContactsTable } from './ManagerContactsTable'
import { usePendingManagers } from '../ManagerPicker/pendingManagers'

const idsOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : value == null ? [] : [value]).map(String)

/**
 * The saved contacts, redrawn against the picker's unsaved value: a manager
 * taken off stays, marked for removal, and one put on is added, marked new.
 *
 * ⚠ **An unsaved addition shows only what the picker told it**: the name the
 * menu or the invite showed, and an address the reader typed themselves. The
 * server reads the saved row alone (`loadManagerContacts`), so a posted form
 * state cannot make it hand over anyone's address.
 */
export function LiveManagerContacts({
  path,
  saved,
}: {
  path: string
  saved: ManagerContactTableRow[]
}) {
  const value = useFormFields(([fields]) => fields[path]?.value)
  const pending = usePendingManagers()

  const current = idsOf(value)
  const savedIds = new Set(saved.map((row) => String(row.id)))

  const rows: ManagerContactTableRow[] = [
    ...saved.map((row) =>
      current.includes(String(row.id)) ? row : { ...row, change: 'removed' as const },
    ),
    ...current
      .filter((id) => !savedIds.has(id))
      .map((id): ManagerContactTableRow => {
        const manager = pending.get(id)
        return {
          id: Number(id),
          name: manager?.name ?? '…',
          email: manager?.email ?? null,
          change: manager?.invited ? 'invited' : 'added',
        }
      }),
  ]

  return rows.length ? <ManagerContactsTable rows={rows} /> : null
}
