'use client'

import useSWR from 'swr'

import type { TranslationReference } from '@/lib/translations/review'

export type ReferenceState = {
  data: TranslationReference | null
  isLoading: boolean
  isError: boolean
}

async function readReference(url: string): Promise<TranslationReference> {
  const res = await fetch(url, { credentials: 'include' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as TranslationReference
}

/**
 * The English and the code-supplied copy beside each key of `globalSlug` in
 * `locale`. Every row of a tab shares one request under its key; a later mount
 * — another tab, another locale — reads it again, so English saved in its own
 * form reaches the next locale opened without a reload.
 */
export function useTranslationReference(globalSlug: string | null, locale: string): ReferenceState {
  const url = globalSlug
    ? `/api/globals/${globalSlug}/translation-reference?locale=${encodeURIComponent(locale)}`
    : null
  const { data, error, isLoading } = useSWR(url, readReference, { revalidateOnFocus: false })
  return { data: data ?? null, isLoading, isError: Boolean(error) }
}
