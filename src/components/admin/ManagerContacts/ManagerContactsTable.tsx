'use client'

import styles from './ManagerContacts.module.css'
import { type StackedColumn, StackedTable } from '../helpers/stackedTable'

/** An unsaved change the manager picker made, shown until the Save. */
export type ManagerContactChange = 'added' | 'invited' | 'removed'

const CHANGE_TEXT: Record<ManagerContactChange, string> = {
  added: 'will be added',
  invited: 'will be invited',
  removed: 'will be removed',
}

export type ManagerContactTableRow = {
  id: number
  name: string
  /** `null` for an unsaved addition the reader never typed the address of. */
  email: string | null
  /** The place they look after. The column shows only where a row names one. */
  region?: string
  /**
   * `null` is a manager who never has. A caller that does not report sign-ins
   * omits the key, and the column goes with it.
   */
  lastSignIn?: { text: string; stale: boolean } | null
  change?: ManagerContactChange
}

/**
 * Who to reach and how, as Payload's condensed `Table`. The field description
 * on a region or an event shows it, and so does the modal a class manager is
 * offered in place of a create button they would be refused.
 *
 * The `mailto:` is safe in an `href` because the address passed Payload's
 * `email` validator on the manager's own row.
 */
export function ManagerContactsTable({ rows }: { rows: ManagerContactTableRow[] }) {
  const columns: StackedColumn[] = [
    {
      accessor: 'name',
      // `data-change` is what the stylesheet colours the whole row by; the
      // hidden words say it to a screen reader.
      cells: rows.map((row) =>
        row.change ? (
          <span key={row.id} data-change={row.change}>
            {row.name}
            <span className="sr-only"> ({CHANGE_TEXT[row.change]})</span>
          </span>
        ) : (
          row.name
        ),
      ),
      heading: 'Name',
    },
  ]

  if (rows.some((row) => row.region !== undefined)) {
    columns.push({
      accessor: 'region',
      cells: rows.map((row) => row.region),
      heading: 'Region',
    })
  }

  columns.push({
    accessor: 'email',
    cells: rows.map((row) =>
      row.email ? (
        <a key={row.id} href={`mailto:${row.email}`}>
          {row.email}
        </a>
      ) : (
        <span key={row.id} className={styles.never}>
          —
        </span>
      ),
    ),
    heading: 'Email',
  })

  if (rows.some((row) => row.lastSignIn !== undefined || row.change === 'invited')) {
    columns.push({
      accessor: 'lastSignIn',
      cells: rows.map((row) =>
        row.change === 'invited' ? (
          <span key={row.id} className={styles.signIn}>
            Will be invited
          </span>
        ) : row.lastSignIn === undefined ? (
          <span key={row.id} className={styles.never}>
            —
          </span>
        ) : row.lastSignIn ? (
          <span
            key={row.id}
            className={row.lastSignIn.stale ? `${styles.signIn} ${styles.stale}` : styles.signIn}
          >
            {row.lastSignIn.text}
          </span>
        ) : (
          <span key={row.id} className={styles.never}>
            Never
          </span>
        ),
      ),
      heading: 'Last signed in',
    })
  }

  return (
    <div className={styles.contacts}>
      <StackedTable appearance="condensed" columns={columns} rows={rows} />
    </div>
  )
}
