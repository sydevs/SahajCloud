import type { PayloadRequest } from 'payload'

/**
 * Run `load` at most once per request, keyed by `key` on `req.context` (#605, #609).
 *
 * The **promise** is memoized, not its resolved value: a bulk operation issues
 * many hooks concurrently, and every caller would clear a resolved-value cache's
 * "not cached yet" check before the first load settles. Storing the promise
 * synchronously collapses the load to exactly one.
 *
 * A failed load is evicted so a later read in the same request can retry;
 * callers already awaiting the in-flight promise still reject together, which
 * is correct — that load did fail.
 */
export function memoizeOnRequest<T>(
  req: PayloadRequest,
  key: string,
  load: () => Promise<T>,
): Promise<T> {
  const ctx = (req.context ?? {}) as Record<string, unknown>
  let inFlight = ctx[key] as Promise<T> | undefined
  if (!inFlight) {
    inFlight = load()
    ctx[key] = inFlight
    req.context = ctx
    void inFlight.catch(() => {
      if (ctx[key] === inFlight) delete ctx[key]
    })
  }
  return inFlight
}

/** The load `memoizeOnRequest` holds for `key` on this request, starting none. */
export function peekOnRequest<T>(req: PayloadRequest, key: string): Promise<T> | undefined {
  return (req.context as Record<string, unknown> | undefined)?.[key] as Promise<T> | undefined
}
