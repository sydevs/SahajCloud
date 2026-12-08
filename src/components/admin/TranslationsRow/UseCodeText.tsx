'use client'

import { Button, CopyIcon } from '@payloadcms/ui'
import React from 'react'

/**
 * The copy a reader sees while the field is empty — the machine translation,
 * or in English the schema's — and a button that puts it in the field to edit.
 * An input shows the same copy as its placeholder; this one covers a field
 * that has text, where a placeholder is hidden.
 */
export const UseCodeText: React.FC<{
  text: string | undefined
  onUse: () => void
  readOnly?: boolean
}> = ({ text, onUse, readOnly }) => {
  if (!text || readOnly) return null
  return (
    <Button
      buttonStyle="icon-label"
      className="translations-row__use-code"
      icon={<CopyIcon />}
      margin={false}
      onClick={onUse}
      size="small"
      tooltip="Copy the machine text into the field to edit it"
    >
      Edit machine text
    </Button>
  )
}
