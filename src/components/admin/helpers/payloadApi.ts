import { isRecord } from '@/lib/utilities/isRecord'

/** A Payload REST list response, read for its documents alone. */
export type PayloadList<T> = { docs?: T[] }

/**
 * One admin read: `GET` a Payload REST path, or throw.
 *
 * Every refusal throws, carrying the server's **own** `errors[0].message` where
 * one is sent: a component telling the reader why it is empty has nothing else
 * to say, and a status code alone names the wrong layer. A caller preferring a
 * placeholder catches it.
 *
 * An unparsable success throws too: a caller waiting on `docs` cannot tell
 * "no list" from "not yet", and keeps its spinner up for good.
 */
export async function payloadFetcher<T>(url: string): Promise<T> {
  // ⚠ `@payloadcms/ui/utilities/api`'s `requests` composes the same credential
  // and is deliberately not used: it is one function per method, so
  // {@link sendJson}, which takes the method as a value, cannot reach it — and
  // half this module on `requests` would be two transports in one.
  const response = await fetch(url, { credentials: 'include' })
  const body: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    throw new Error(refusalMessage(body) ?? `The server answered ${response.status}.`)
  }
  if (!isRecord(body)) throw new Error(`The server answered ${response.status} with no document.`)

  return body as T
}

/**
 * Every message off Payload's error envelope, where it sent any.
 *
 * Exported because the envelope is the server's, not this module's: an admin
 * control that writes rather than reading a list wants the same sentences, and
 * every caller that re-typed `{ errors?: { message?: string }[] }` by hand was
 * another spelling of it. A bulk write reports them all; everything else shows
 * {@link refusalMessage}, the first.
 */
export function refusalMessages(body: unknown): string[] {
  if (!isRecord(body) || !Array.isArray(body.errors)) return []

  return body.errors.flatMap((entry: unknown) =>
    isRecord(entry) && typeof entry.message === 'string' ? [entry.message] : [],
  )
}

/** The first message off Payload's error envelope, where it sent one. */
export function refusalMessage(body: unknown): string | undefined {
  return refusalMessages(body)[0]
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
 * Several callers composed the cookie, the headers and the parse of a body
 * that may not be JSON by copy, and each told a network failure from a refusal
 * differently or not at all. `status: 0` is the one that never got an answer.
 * It throws nothing and reads nothing: a success body is each endpoint's own
 * shape, and a refusal is {@link refusalMessage}'s.
 *
 * ⚠ **No `body` means no `Content-Type` either**, so a `POST` to an endpoint
 * taking no arguments is the request it was before this helper existed.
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
