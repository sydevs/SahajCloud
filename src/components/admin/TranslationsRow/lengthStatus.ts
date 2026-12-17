/**
 * Soft per-key length status for a translation's UI slot.
 *
 * `maxLength` is advisory by default: an over-length string still saves, and the
 * admin shows a per-row reference ("max 14 characters"), then a live count against
 * the max ("18 / 14 characters") and a warning once it is exceeded.
 *
 * A `strict` key is different: its limit is emitted into the field's JSON Schema,
 * so Payload refuses the save. `blocking` says so, and the row renders an error
 * rather than a warning — otherwise the admin promises a save the server rejects.
 */
export interface LengthStatus {
  /** The key's character budget. */
  maxLength: number
  /** Longest value's length, in code points. */
  length: number
  /** True once the longest value exceeds `maxLength`. */
  over: boolean
  /** True when going over will be refused on save (a `strict` key). */
  blocking: boolean
}

export function lengthStatus(
  value: string | string[],
  maxLength?: number,
  strict = false,
): LengthStatus | null {
  if (typeof maxLength !== 'number' || maxLength <= 0) return null
  // Counted in Unicode code points, not UTF-16 units, so an emoji or a rare CJK
  // glyph counts once — closer to "characters a reader sees" for the international
  // copy this serves. A plural row shares one counter across its category inputs,
  // so the longest of several values wins.
  const values = Array.isArray(value) ? value : [value]
  const length = values.reduce((max, v) => Math.max(max, [...v].length), 0)
  const over = length > maxLength
  return { maxLength, length, over, blocking: strict && over }
}
