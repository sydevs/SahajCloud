import type { PayloadRequest } from 'payload'

/**
 * A copy of `req` naming no locale, for a nested read whose answer must not follow the caller's
 * `?locale=`: `requestedLocale` answers `undefined` under it.
 *
 * Not `localeIsolatedReq`, which repoints a nested read at another locale. This leaves `req.locale`
 * alone, so the read still answers in the caller's language — it removes only the caller's claim to
 * have asked for it.
 */
export function localeFreeReq(req: PayloadRequest): PayloadRequest {
  const searchParams = new URLSearchParams(req.searchParams)
  searchParams.delete('locale')
  return { ...req, searchParams } as PayloadRequest
}
