/**
 * Resolve a Payload relationship value to its numeric id. Relationship fields
 * arrive either as a bare id (depth 0) or a populated doc (depth ≥ 1); this
 * normalises both to the id, or `null` when neither shape applies.
 */
export function relationId(value: unknown): number | null {
  if (typeof value === 'number') return value
  if (value && typeof value === 'object' && 'id' in value) {
    const id = (value as { id: unknown }).id
    return typeof id === 'number' ? id : null
  }
  return null
}

/**
 * Whether this save leaves a relationship where it found it.
 *
 * ⚠ **A stored value is not this save's decision.** Payload re-runs every
 * validator on every save, and `validateFilterOptions`' own read passes no
 * `trash: true` — so re-judging a stored id made every page under a trashed
 * section unsaveable, and would do the same to a meditation whose thumbnail is
 * trashed or re-tagged. Only a change is this save's to refuse.
 */
export function relationUnchanged(value: unknown, previousValue: unknown): boolean {
  const id = relationId(value)
  return id !== null && id === relationId(previousValue)
}
