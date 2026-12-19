'use client'

import { Button } from '@payloadcms/ui'
import React from 'react'

import styles from './labelWithAction.module.css'

/**
 * A field's heading with one quiet text link beside it, such as Regions' "Import
 * classes". The heading is the caller's own, so a group keeps Payload's group
 * title and a join keeps its field label.
 */
export function LabelWithAction({
  action,
  children,
  to,
}: {
  action: string
  children: React.ReactNode
  to: string
}) {
  return (
    <div className={styles.row}>
      {children}
      <Button buttonStyle="none" className={styles.action} el="link" margin={false} to={to}>
        {action}
      </Button>
    </div>
  )
}
