'use client'

import { useEffect, useState } from 'react'

import type { TranslationReference } from '@/lib/translations/review'

export type ReferenceState = {
  data: TranslationReference | null
  isLoading: boolean
  isError: boolean
}

type CacheEntry = { promise: Promise<void>; state: ReferenceState }

/**
 * One request per global and locale, shared by every row: a tab of 50 rows
 * subscribes to the same promise. Not invalidated by a save, because neither
 * half changes with one — the code half ships with a deploy, and the English
 * half moves only when English is saved, in another locale's form.
 */
const cache = new Map<string, CacheEntry>()

function load(globalSlug: string, locale: string): CacheEntry {
  const entry: CacheEntry = {
    state: { data: null, isLoading: true, isError: false },
    promise: fetch(
      `/api/globals/${globalSlug}/translation-reference?locale=${encodeURIComponent(locale)}`,
      { credentials: 'include' },
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        entry.state = {
          data: (await res.json()) as TranslationReference,
          isLoading: false,
          isError: false,
        }
      })
      .catch(() => {
        entry.state = { data: null, isLoading: false, isError: true }
      }),
  }
  return entry
}

/** The English and the code-supplied copy beside each key of `globalSlug` in `locale`. */
export function useTranslationReference(globalSlug: string | null, locale: string): ReferenceState {
  const [, rerender] = useState(0)
  const key = globalSlug ? `${globalSlug}|${locale}` : null

  useEffect(() => {
    if (!globalSlug || !key) return
    let entry = cache.get(key)
    if (!entry) {
      entry = load(globalSlug, locale)
      cache.set(key, entry)
    }
    if (entry.state.isLoading) void entry.promise.then(() => rerender((n) => n + 1))
  }, [globalSlug, key, locale])

  if (!key) return { data: null, isLoading: false, isError: false }
  return cache.get(key)?.state ?? { data: null, isLoading: true, isError: false }
}
