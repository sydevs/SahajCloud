'use client'

import type { ReactNode } from 'react'

import styles from './LinkButton.module.css'

/**
 * A control drawn as a link.
 *
 * ⚠ A button, not an `<a href>`: inside a document form with unsaved edits,
 * Payload's leave guard catches a click on any link and answers "Leave without
 * saving" before the handler runs.
 */
export const LinkButton = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
  <button className={styles.linkButton} onClick={onClick} type="button">
    {children}
  </button>
)
