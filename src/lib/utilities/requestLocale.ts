import type { PayloadRequest } from 'payload'

/**
 * The locale this request named for itself, or `undefined` where it named none.
 *
 * `req.locale` cannot answer this. `createPayloadRequest` reads `?locale=`, then `sanitizeLocales`
 * resolves an absent, empty or unknown value to the default locale — so by the time a hook runs, a
 * read that named nothing looks exactly like one that named the default, and only the query
 * parameter's presence separates them. `all` and `*` name no single language, so they answer
 * `undefined` too. The value is `req.locale` rather than the raw parameter, so the caller gets the
 * locale the rest of the response is in.
 */
export function requestedLocale(req: PayloadRequest): string | undefined {
  if (!req.searchParams?.get('locale')) return undefined
  return req.locale === 'all' ? undefined : req.locale
}

/**
 * A copy of `req` naming no locale, for a nested read whose answer must not follow the caller's
 * `?locale=`: {@link requestedLocale} answers `undefined` under it.
 *
 * Not `localeIsolatedReq`, which repoints a nested read at another locale. This leaves `req.locale`
 * alone, so the read still answers in the caller's language — it removes only the caller's claim to
 * have asked for it.
 */
export function localeFreeReq(req: PayloadRequest): PayloadRequest {
  const searchParams = new URLSearchParams(req.searchParams)
  searchParams.delete('locale')
  const query = { ...req.query }
  delete query.locale
  return { ...req, searchParams, query } as PayloadRequest
}
