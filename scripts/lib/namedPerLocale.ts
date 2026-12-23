/**
 * Whether a field read with `locale: 'all'` holds more than one value across its locales: a name
 * a run has already given each locale, where a copy reads the same everywhere.
 */
export function namedPerLocale(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  return new Set(Object.values(value).filter(Boolean)).size > 1
}
