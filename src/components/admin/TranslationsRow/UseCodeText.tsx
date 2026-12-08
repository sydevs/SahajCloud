'use client'

import { Button, CopyIcon } from '@payloadcms/ui'
import React from 'react'

/** A button that copies the code text — machine, or in English the default — into an empty field to edit. */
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
