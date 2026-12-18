import React from 'react'

import styles from './SummaryCard.module.css'

export interface SummaryCardItem {
  label: React.ReactNode
  value: React.ReactNode
}

/**
 * A bordered, read-only summary: label and value pairs, anything below them,
 * and a link to where they are changed — for a tab that shows what another
 * view owns rather than offering a second place to edit it.
 */
export function SummaryCard({
  items,
  children,
  link,
  stacked,
}: {
  items: SummaryCardItem[]
  children?: React.ReactNode
  link?: { href: string; label: React.ReactNode }
  /** Each label above its value, divided from the next — for a label as long as a question. */
  stacked?: boolean
}): React.ReactElement {
  return (
    <div className={styles.card}>
      <dl className={stacked ? `${styles.list} ${styles.stacked}` : styles.list}>
        {items.map((item, index) => (
          <React.Fragment key={index}>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </React.Fragment>
        ))}
      </dl>
      {children}
      {link ? (
        <a className={styles.link} href={link.href}>
          {link.label}
        </a>
      ) : null}
    </div>
  )
}
