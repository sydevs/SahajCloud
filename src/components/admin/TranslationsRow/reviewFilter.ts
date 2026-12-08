'use client'

import { useSyncExternalStore } from 'react'

/**
 * Whether a translations global's rows show every key or only those still
 * owed a review. One value per global, shared by the toolbar that sets it and
 * every row that reads it; it lasts until the page reloads.
 */
export type ReviewFilter = 'all' | 'unreviewed'

const filters = new Map<string, ReviewFilter>()
const listeners = new Set<() => void>()

export function setReviewFilter(globalSlug: string, filter: ReviewFilter): void {
  filters.set(globalSlug, filter)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useReviewFilter(globalSlug: string | null): ReviewFilter {
  return useSyncExternalStore(
    subscribe,
    () => (globalSlug ? (filters.get(globalSlug) ?? 'all') : 'all'),
    () => 'all',
  )
}
