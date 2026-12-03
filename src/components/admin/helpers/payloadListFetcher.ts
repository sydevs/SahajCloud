import { isRecord } from '@/lib/utilities/isRecord'

/** A Payload REST list response, read for its documents alone. */
export type PayloadList<T> = { docs?: T[] }

/**
 * One admin list read: `GET` a Payload REST list, or throw.
 *
 * Every refusal throws, carrying the server's **own** `errors[0].message` where
 * one is sent — a component telling the reader why it is empty has nothing else
 * to say, and a status code alone names the wrong layer. A caller that would
 * rather render a placeholder catches it; one that would rather explain itself
 * shows the message.
 *
 * `!response.ok` is the whole refusal test. A list `GET` never answers 201, so
 * the `status > 201` one caller used agrees with this on every real response.
 *
 * An unparsable success body throws too, rather than resolving to nothing: a
 * caller waiting on `docs` cannot tell "no list" from "not yet" and would keep
 * its spinner up for good.
 */
export async function payloadListFetcher<T>(url: string): Promise<PayloadList<T>> {
  // `credentials: 'include'` is how `@payloadcms/ui`'s own `requests.get`
  // spells it. Not called here: it sits on no public entry point, only the
  // deep `@payloadcms/ui/utilities/api`.
  const response = await fetch(url, { credentials: 'include' })
  const body: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    throw new Error(refusalMessage(body) ?? `The server answered ${response.status}.`)
  }
  if (!isRecord(body)) throw new Error(`The server answered ${response.status} with no list.`)

  return body as PayloadList<T>
}

/**
 * The first message off Payload's error envelope, where it sent one.
 *
 * Exported because the envelope is the server's, not this fetcher's: an admin
 * control that POSTs rather than reading a list wants the same sentence, and
 * every caller that re-typed `{ errors?: { message?: string }[] }` by hand was
 * a third spelling of it.
 */
export function refusalMessage(body: unknown): string | undefined {
  if (!isRecord(body) || !Array.isArray(body.errors)) return undefined
  const first: unknown = body.errors[0]

  return isRecord(first) && typeof first.message === 'string' ? first.message : undefined
}

/** What a POST answered. `status` is 0 when the request never reached the server. */
export interface PostResult {
  ok: boolean
  status: number
  body: unknown
}

/**
 * One admin write: `POST` JSON to a Payload endpoint, and hand back the answer.
 *
 * Every caller composes the admin cookie, the JSON headers and the parse of a
 * body that may not be JSON at all; three did so by copy, and each told a
 * network failure from a refusal differently or not at all. `status: 0` is the
 * one that never got an answer, so a caller with its own words for that case
 * can still say them.
 *
 * It throws nothing and reads nothing: the body is handed over raw, because a
 * success body is each endpoint's own shape and a refusal is
 * {@link refusalMessage}'s.
 */
export async function postJson(url: string, body?: unknown): Promise<PostResult> {
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }).catch(() => null)

  if (!response) return { ok: false, status: 0, body: null }

  return { ok: response.ok, status: response.status, body: await response.json().catch(() => null) }
}
