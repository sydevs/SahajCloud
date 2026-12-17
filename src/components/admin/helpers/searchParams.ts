/**
 * Readers for a server component's `searchParams`, shared by every admin view
 * that keeps its state in the URL.
 *
 * Next hands a repeated key over as an array, so a visitor appending
 * `?page=1&page=2` decides which value wins. Both readers take the first.
 *
 * ⚠ `req.searchParams` is not this query. `Root` rebuilds the request URL by
 * `qs.stringify`-ing this same object, which spells a repeated key `page[0]`
 * and `page[1]` — so `req.searchParams.get('page')` is null in exactly the
 * case these two readers exist for.
 */
type SearchParams = Record<string, string | string[] | undefined> | undefined

/** The first value of `key`, or undefined. */
export function firstParam(params: SearchParams, key: string): string | undefined {
  const value = params?.[key]
  return Array.isArray(value) ? value[0] : value
}

/** A page number, at least 1, falling back to the first page. */
export function pageParam(params: SearchParams, key = 'page'): number {
  return Math.max(1, Number.parseInt(firstParam(params, key) ?? '', 10) || 1)
}
