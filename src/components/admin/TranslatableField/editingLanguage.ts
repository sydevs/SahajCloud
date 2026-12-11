'use client'

import { useCallback, useSyncExternalStore } from 'react'

/**
 * The language a manager is editing a document's translatable fields in,
 * shared by every `TranslatableField` on the page: switching the title to
 * French switches the description with it.
 */
let current: string | null = null
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const snapshot = () => current

export function useEditingLanguage(): [string | null, (language: string) => void] {
  const language = useSyncExternalStore(subscribe, snapshot, () => null)
  const setLanguage = useCallback((next: string) => {
    if (next === current) return
    current = next
    for (const listener of listeners) listener()
  }, [])
  return [language, setLanguage]
}
