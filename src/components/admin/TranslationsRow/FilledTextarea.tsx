'use client'

import React, { useState } from 'react'

import { isFilled } from '@/lib/translations/catalog'

import { AutoGrowTextarea } from './AutoGrowTextarea'

export interface FilledTextareaProps {
  /** What the editor saved for this locale; blank when nothing is. */
  value: string
  /** The text a reader sees when nothing is saved: the machine translation, or English's default. */
  fill: string | undefined
  onChange: (next: string) => void
  readOnly?: boolean
  ariaLabel: string
}

/**
 * A translation input that shows the text a reader would get when the editor
 * has saved none, so it is edited in place rather than retyped. The fill is
 * never put in the form: a save drops a value equal to it anyway, and a form
 * holding it would read as changed on open.
 *
 * Clearing the field while it has focus leaves it empty to type into; on blur
 * an empty field shows the fill again, which is what its reader gets.
 */
export const FilledTextarea: React.FC<FilledTextareaProps> = ({
  value,
  fill,
  onChange,
  readOnly,
  ariaLabel,
}) => {
  const [cleared, setCleared] = useState(false)
  const showsFill = fill !== undefined && !isFilled(value) && !cleared

  return (
    <AutoGrowTextarea
      value={showsFill ? fill : value}
      onChange={(next) => {
        setCleared(!isFilled(next))
        onChange(next)
      }}
      onBlur={() => setCleared(false)}
      machine={showsFill || value === fill}
      readOnly={readOnly}
      ariaLabel={ariaLabel}
    />
  )
}
