/**
 * The closed set of 12 subtle-system nodes (chakras + nadis).
 *
 * In `src/lib/` because three owners read it — the `subtle-system-nodes` collection's `slug`
 * options, the Meditations `fallbackTitle` hook, and the admin `FrameEditor` — and because
 * `FrameEditor` is client-side: importing it from the collection file would drag server-only
 * collection and editor code into the browser bundle.
 *
 * The migration creating `subtle_system_nodes` seeds exactly these slugs, so adding or
 * removing one needs a new migration as well as a code change.
 */
export const SUBTLE_SYSTEM_NODE_OPTIONS = [
  { label: 'Mooladhara', value: 'mooladhara' },
  { label: 'Swadhistan', value: 'swadhistan' },
  { label: 'Nabhi', value: 'nabhi' },
  { label: 'Void', value: 'void' },
  { label: 'Anahat', value: 'anahat' },
  { label: 'Vishuddhi', value: 'vishuddhi' },
  { label: 'Agnya', value: 'agnya' },
  { label: 'Sahasrara', value: 'sahasrara' },
  { label: 'Kundalini', value: 'kundalini' },
  { label: 'Right Channel', value: 'pingala' },
  { label: 'Left Channel', value: 'ida' },
  { label: 'Center Channel', value: 'sushumna' },
] as const

export type SubtleSystemNodeSlug = (typeof SUBTLE_SYSTEM_NODE_OPTIONS)[number]['value']

/**
 * The display label for a node slug, falling back to the slug itself for one
 * the list above does not hold.
 */
export function subtleSystemNodeLabel(slug: string): string {
  return SUBTLE_SYSTEM_NODE_OPTIONS.find((option) => option.value === slug)?.label ?? slug
}
