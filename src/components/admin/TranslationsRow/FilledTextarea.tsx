'use client'

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { isFilled } from '@/lib/translations/catalog'

export interface FilledTextareaProps {
  /** What the editor saved for this locale; blank when nothing is. */
  value: string
  /** The text a reader sees when nothing is saved: the machine translation, or English's default. */
  fill: string | undefined
  onChange: (next: string) => void
  readOnly?: boolean
  ariaLabel: string
}

function fit(el: HTMLTextAreaElement): void {
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
}

/**
 * A translation input in Payload's own textarea markup, fitted to its text as
 * it grows and shrinks. Payload's `TextareaInput` sizes by `rows` or
 * `field-sizing`, which not every browser supports, and takes no `onBlur` or
 * `aria-label`.
 *
 * With nothing saved it shows the text a reader gets, so it is edited in place
 * rather than retyped. The fill is never put in the form: a save drops a value
 * equal to it anyway, and a form holding it would read as changed on open.
 * Clearing the field while it has focus leaves it empty to type into; on blur
 * an empty field shows the fill again.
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
  const shown = showsFill ? fill : value
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    if (ref.current) fit(ref.current)
  }, [shown])

  // The form narrows when Live Preview opens, and text wraps onto more lines.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let width: number | undefined
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.contentRect.width
      if (next === width) return
      // The first report is the width at mount, which the layout effect has fitted.
      if (width !== undefined) fit(el)
      width = next
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <div className={['field-type', 'textarea', readOnly && 'read-only'].filter(Boolean).join(' ')}>
      <div className="textarea-outer">
        <textarea
          ref={ref}
          value={shown}
          onChange={(e) => {
            setCleared(!isFilled(e.target.value))
            onChange(e.target.value)
          }}
          onBlur={() => setCleared(false)}
          data-machine={showsFill || value === fill || undefined}
          disabled={readOnly}
          rows={1}
          aria-label={ariaLabel}
        />
      </div>
    </div>
  )
}
