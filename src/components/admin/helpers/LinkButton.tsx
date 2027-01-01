'use client'

import type { ReactNode } from 'react'

import styles from './LinkButton.module.css'

/** The same look, for an element someone else's component renders. */
export const linkButtonClass = styles.linkButton

/**
 * A control drawn as a link.
 *
 * ⚠ A button, not an `<a href>`: inside a document form with unsaved edits,
 * Payload's leave guard catches a click on any link and answers "Leave without
 * saving" before the handler runs.
 */
export const LinkButton = ({
  children,
  className,
  label,
  onClick,
}: {
  children: ReactNode
  className?: string
  /** An accessible name, where the visible text alone does not say what it opens. */
  label?: string
  onClick: () => void
}) => (
  <button
    aria-label={label}
    className={className ? `${styles.linkButton} ${className}` : styles.linkButton}
    onClick={onClick}
    type="button"
  >
    {children}
  </button>
)
