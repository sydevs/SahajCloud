'use client'

import React, { useEffect, useLayoutEffect, useRef } from 'react'

export interface AutoGrowTextareaProps {
  value: string
  onChange: (next: string) => void
  onBlur?: () => void
  /** Shows code's text rather than the editor's own, drawn apart (styles.css). */
  machine?: boolean
  readOnly?: boolean
  ariaLabel?: string
}

function fit(el: HTMLTextAreaElement): void {
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
}

/**
 * A textarea in Payload's own textarea markup, so it takes that field's look,
 * fitted to its text as it grows and shrinks. Payload's `TextareaInput` sizes
 * by `rows` or `field-sizing`, which not every browser supports, and takes no
 * `onBlur` or `aria-label`.
 */
export const AutoGrowTextarea: React.FC<AutoGrowTextareaProps> = ({
  value,
  onChange,
  onBlur,
  machine,
  readOnly,
  ariaLabel,
}) => {
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    if (ref.current) fit(ref.current)
  }, [value])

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
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          data-machine={machine || undefined}
          disabled={readOnly}
          rows={1}
          aria-label={ariaLabel}
        />
      </div>
    </div>
  )
}
