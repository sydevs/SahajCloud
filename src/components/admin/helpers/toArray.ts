/** A relationship value — one, many or none — as a list. */
export const toArray = <T>(value: null | T | T[] | undefined): T[] =>
  Array.isArray(value) ? value : value == null ? [] : [value]
