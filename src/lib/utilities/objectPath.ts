import { isRecord } from './isRecord'

/**
 * Reading and writing a dotted path on a plain object — a data path, or the
 * `select` that mirrors it. Both nest the same way, which is why the `select`
 * repair and the translatable-fields plugin share one spelling of the walk.
 */

/** The value at a dotted path, or undefined. */
export function getPath(data: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), data)
}

/**
 * Write `value` at a dotted path, creating the objects above it.
 *
 * ⚠ It replaces a non-object standing where a parent belongs, so a caller that
 * must not narrow an existing `true` checks for one first (`isWholeSelected`).
 */
export function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.')
  const last = keys.pop() as string
  let at = target
  for (const key of keys) {
    if (!isRecord(at[key])) at[key] = {}
    at = at[key] as Record<string, unknown>
  }
  at[last] = value
}

/** Remove the value at a dotted path. */
export function deletePath(target: Record<string, unknown>, path: string): void {
  const keys = path.split('.')
  const last = keys.pop() as string
  if (keys.length === 0) {
    delete target[last]
    return
  }
  const parent = getPath(target, keys.join('.'))
  if (isRecord(parent)) delete parent[last]
}

/**
 * Whether an ancestor of this path is selected whole — `{ address: true }`
 * already names `address.room`, and writing the leaf would narrow it.
 */
export function isWholeSelected(select: unknown, path: string): boolean {
  const keys = path.split('.')
  keys.pop()
  let at = ''
  for (const key of keys) {
    at = at ? `${at}.${key}` : key
    if (getPath(select, at) === true) return true
  }
  return false
}
