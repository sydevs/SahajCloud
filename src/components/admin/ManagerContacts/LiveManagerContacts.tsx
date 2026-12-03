'use client'

import { useFormFields } from '@payloadcms/ui'

import { type ManagerContactTableRow, ManagerContactsTable } from './ManagerContactsTable'
import { toArray } from '../helpers/toArray'
import { useKnownManagers } from '../ManagerPicker/knownManagers'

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
  const known = useKnownManagers()

  const current = toArray(value).map(String)
  const savedIds = new Set(saved.map((row) => String(row.id)))

  const rows: ManagerContactTableRow[] = [
    ...saved.map((row) =>
      current.includes(String(row.id)) ? row : { ...row, change: 'removed' as const },
    ),
    ...current
      .filter((id) => !savedIds.has(id))
      .map((id): ManagerContactTableRow => {
        const manager = known.get(id)
        return {
          id: Number(id),
          name: manager?.name ?? '…',
          email: manager?.email ?? null,
          ...(manager?.invited ? { lastSignIn: { text: 'Will be invited', stale: false } } : {}),
          change: 'added',
        }
      }),
  ]

  return rows.length ? <ManagerContactsTable rows={rows} /> : null
}
