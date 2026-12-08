'use client'

import React, { useLayoutEffect, useRef } from 'react'

export interface AutoGrowTextareaProps {
  value: string
  onChange: (next: string) => void
  onBlur?: () => void
  /** Shows code's text rather than the editor's own, drawn apart (styles.css). */
  machine?: boolean
  readOnly?: boolean
  placeholder?: string
  ariaLabel?: string
}

/**
 * Lightweight wrapper that mimics Payload's `TextareaInput` look (styling
 * inherited from `.translations-row__input-cell textarea` in styles.css) but
 * fits the textarea's height to its text, growing and shrinking with it.
 * Payload's built-in TextareaInput has no autosize, only a fixed `rows` prop.
 */
export const AutoGrowTextarea: React.FC<AutoGrowTextareaProps> = ({
  value,
  onChange,
  onBlur,
  machine,
  readOnly,
  placeholder,
  ariaLabel,
}) => {
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      el.style.height = 'auto'
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
    }
    fit()
    // The form narrows when Live Preview opens, and text wraps onto more lines.
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      fit()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [value])

  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      data-machine={machine || undefined}
      disabled={readOnly}
      rows={1}
      placeholder={placeholder}
      aria-label={ariaLabel}
    />
  )
}
