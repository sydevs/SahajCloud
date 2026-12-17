import type { PayloadRequest } from 'payload'

/**
 * A shallow copy of `req` to hand to a nested Local API call that reads a
 * **different locale** than the one the caller is operating in.
 *
 * Payload's `createLocalReq` assigns straight onto the request it is given
 * (`payload/dist/utilities/createLocalReq.js`), so a nested read naming a locale
 * repoints the caller's own — every later step of a write then runs under it.
 *
 * Skip it when the nested call uses the caller's own locale — unless reads run
 * concurrently on one `req`, where `createLocalReq` assigns both keys before the
 * operation reads them back (#982, `src/collections/AGENTS.md`).
 */
export function localeIsolatedReq(req: PayloadRequest): PayloadRequest {
  // A shallow copy shares `context`, `transactionID`, `user` and `payload` by
  // reference, so access control and the transaction are unaffected — only
  // `locale` and `fallbackLocale` become the copy's own.
  if (!req.searchParams?.has('locale')) return { ...req } as PayloadRequest
  // ⚠ **The copy also drops `?locale=` from `searchParams`** (#1391), so
  // `requestedLocale` answers `undefined` under it. A nested read is not the
  // caller's HTTP request, and that parameter is what a `webUrl` reads to pick
  // the owner's page in the caller's language.
  const searchParams = new URLSearchParams(req.searchParams)
  searchParams.delete('locale')
  return { ...req, searchParams } as PayloadRequest
}
