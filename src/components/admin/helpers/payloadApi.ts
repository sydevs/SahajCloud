import { isRecord } from '@/lib/utilities/isRecord'

/** A Payload REST list response, read for its documents alone. */
export type PayloadList<T> = { docs?: T[] }

/**
 * One admin read: `GET` a Payload REST path, or throw.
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
 *
 * A list read spells its own shape — `payloadFetcher<PayloadList<Transcript>>`
 * — because a list and a document differ only in the type a caller wants back.
 */
export async function payloadFetcher<T>(url: string): Promise<T> {
  // `credentials: 'include'` is how `@payloadcms/ui`'s own `requests.get`
  // spells it. Not called here: it sits on no public entry point, only the
  // deep `@payloadcms/ui/utilities/api`.
  const response = await fetch(url, { credentials: 'include' })
  const body: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    throw new Error(refusalMessage(body) ?? `The server answered ${response.status}.`)
  }
  if (!isRecord(body)) throw new Error(`The server answered ${response.status} with no document.`)

  return body as T
}

/**
 * The first message off Payload's error envelope, where it sent one.
 *
 * Exported because the envelope is the server's, not this module's: an admin
 * control that POSTs rather than reading a list wants the same sentence, and
 * every caller that re-typed `{ errors?: { message?: string }[] }` by hand was
 * a third spelling of it.
 */
export function refusalMessage(body: unknown): string | undefined {
  if (!isRecord(body) || !Array.isArray(body.errors)) return undefined
  const first: unknown = body.errors[0]

  return isRecord(first) && typeof first.message === 'string' ? first.message : undefined
}

/** What a write answered. `status` is 0 when the request never reached the server. */
export interface PostResult {
  ok: boolean
  status: number
  body: unknown
}

/**
 * One admin write: send JSON to a Payload path, and hand back the answer.
 *
 * Every caller composes the admin cookie, the JSON headers and the parse of a
 * body that may not be JSON at all; three did so by copy, and each told a
 * network failure from a refusal differently or not at all. `status: 0` is the
 * one that never got an answer, so a caller with its own words for that case
 * can still say them.
 *
 * It throws nothing and reads nothing: the body is handed over raw, because a
 * success body is each endpoint's own shape and a refusal is
 * {@link refusalMessage}'s. `method` is at the call site because a `PATCH` to
 * `/api/clients/:id` and a `POST` to an endpoint of its own are read very
 * differently by whoever opens the file.
 *
 * ⚠ **A request with no `body` sends no `Content-Type` either**, so a `POST` to
 * an endpoint taking no arguments is the request it was before this helper
 * existed.
 */
export async function sendJson(
  url: string,
  { method = 'POST', body, signal }: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<PostResult> {
  const response = await fetch(url, {
    method,
    credentials: 'include',
    ...(body !== undefined && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    ...(signal && { signal }),
  }).catch(() => null)

  if (!response) return { ok: false, status: 0, body: null }

  return { ok: response.ok, status: response.status, body: await response.json().catch(() => null) }
}

/**
 * POST `endpoint`, then load `to`. Answers `false` when the request failed, so
 * the caller keeps its own busy state and its own failure copy.
 *
 * ⚠ **A full page load, never a router push.** Both callers change who is
 * signed in, and Payload's auth provider reads the user once, when the admin
 * mounts — so the provider and the server-rendered nav must both start again
 * from the new one.
 */
export async function postAndReload(endpoint: string, to: string): Promise<boolean> {
  const { ok } = await sendJson(endpoint)
  if (!ok) return false
  window.location.assign(to)
  return true
}
