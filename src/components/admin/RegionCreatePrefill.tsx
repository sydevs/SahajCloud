'use client'

import { useDocumentInfo, useField, useForm, useFormInitializing } from '@payloadcms/ui'
import { useSearchParams } from 'next/navigation'
import React, { useEffect, useRef } from 'react'

/**
 * Seeds a new region's `level` + `parent` from `?childLevel` / `?parent` in the
 * URL, which Payload has no native prefill for — once, on create only. Waits out
 * form initialization, whose server form-state merge clobbers an earlier write,
 * and sets `level` last: that reveals `parent` and re-syncs state, keeping it.
 */
const RegionCreatePrefill: React.FC = () => {
  const { id } = useDocumentInfo()
  const initializing = useFormInitializing()
  const searchParams = useSearchParams()
  const { dispatchFields } = useForm()
  const { setValue: setLevel } = useField<string>({ path: 'level' })
  const applied = useRef(false)

  useEffect(() => {
    if (applied.current || id || initializing) return
    const parent = searchParams.get('parent')
    const childLevel = searchParams.get('childLevel')
    if (!parent || !childLevel) return
    applied.current = true
    dispatchFields({ type: 'UPDATE', path: 'parent', value: Number(parent) })
    setLevel(childLevel)
  }, [id, initializing, searchParams, dispatchFields, setLevel])

  return null
}

export default RegionCreatePrefill
