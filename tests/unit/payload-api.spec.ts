/**
 * The admin's one read and one write against Payload's REST API, which several
 * components each shared by copy before #986 and #1409.
 *
 * Each case stubs `globalThis.fetch` and asserts what the helper does with a
 * real `Response`, because the behaviours that differed between the copies —
 * the credentials, the refusal test, what a refusal becomes, and whether a
 * network failure was told from one — are all readable only from the response.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { type PayloadList, payloadFetcher, sendJson } from '@/components/admin/helpers/payloadApi'

type Doc = { id: number }

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const answering = (response: Response) => {
  const stub = vi.fn(async () => response)
  vi.stubGlobal('fetch', stub)
  return stub
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('payloadFetcher', () => {
  it('hands back the list a success answers', async () => {
    answering(json({ docs: [{ id: 1 }, { id: 2 }] }))

    expect(await payloadFetcher<PayloadList<Doc>>('/api/images')).toEqual({
      docs: [{ id: 1 }, { id: 2 }],
    })
  })

  it('sends the admin cookie', async () => {
    const stub = answering(json({ docs: [] }))

    await payloadFetcher<PayloadList<Doc>>('/api/images')

    expect(stub).toHaveBeenCalledWith('/api/images', { credentials: 'include' })
  })

  it('leaves a list with no docs key alone, rather than inventing one', async () => {
    answering(json({ totalDocs: 0 }))

    expect(await payloadFetcher<PayloadList<Doc>>('/api/images')).toEqual({ totalDocs: 0 })
  })

  /**
   * The message is the point: a component explaining why it is empty has
   * nothing else to say, and `frameFetcher` threw a status line that named the
   * transport rather than the refusal.
   */
  it('throws the server’s own message on a refusal', async () => {
    answering(json({ errors: [{ message: 'You are not allowed to perform this action.' }] }, 403))

    await expect(payloadFetcher<PayloadList<Doc>>('/api/images')).rejects.toThrow(
      'You are not allowed to perform this action.',
    )
  })

  it('falls back to the status where a refusal sends no message', async () => {
    answering(json({}, 500))

    await expect(payloadFetcher<PayloadList<Doc>>('/api/images')).rejects.toThrow('answered 500')
  })

  it('throws on a refusal whose body is not JSON at all', async () => {
    answering(new Response('<html>502 Bad Gateway</html>', { status: 502 }))

    await expect(payloadFetcher<PayloadList<Doc>>('/api/images')).rejects.toThrow('answered 502')
  })

  /** A caller waiting on `docs` cannot tell "no list" from "not yet". */
  it('throws rather than resolving to nothing on an unparsable success', async () => {
    answering(new Response('not json', { status: 200 }))

    await expect(payloadFetcher<PayloadList<Doc>>('/api/images')).rejects.toThrow('no document')
  })
})

/**
 * The one admin write, which three controls shared by copy. Each case reads the
 * answer the same way a caller does, because what differed between the copies —
 * whether a network failure was told from a refusal — is only visible there.
 */
describe('sendJson', () => {
  it('sends the admin cookie, the JSON headers and the body', async () => {
    const stub = answering(json({ ok: true }))

    await sendJson('/api/managers/help-request', { body: { message: 'Help.' } })

    expect(stub).toHaveBeenCalledWith('/api/managers/help-request', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: '{"message":"Help."}',
    })
  })

  /** A re-request endpoint takes no arguments, and sent no Content-Type before. */
  it('sends no body and no JSON header when the caller names none', async () => {
    const stub = answering(json({ queued: true }))

    await sendJson('/api/meditations/7/transcribe')

    expect(stub).toHaveBeenCalledWith('/api/meditations/7/transcribe', {
      method: 'POST',
      credentials: 'include',
    })
  })

  /** The Install tab saves part of a record through Payload's own PATCH. */
  it('takes the method from the call site', async () => {
    const stub = answering(json({ id: 4 }))

    await sendJson('/api/clients/4', { method: 'PATCH', body: { enabled: true } })

    expect(stub).toHaveBeenCalledWith(
      '/api/clients/4',
      expect.objectContaining({ method: 'PATCH', body: '{"enabled":true}' }),
    )
  })

  /** The email preview re-renders per pause in typing; the older render is dropped. */
  it('passes an abort signal through', async () => {
    const stub = answering(json({ html: '<p/>' }))
    const abort = new AbortController()

    await sendJson('/api/clients/4/email-preview', { body: {}, signal: abort.signal })

    expect(stub).toHaveBeenCalledWith(
      '/api/clients/4/email-preview',
      expect.objectContaining({ signal: abort.signal }),
    )
  })

  it('hands back the parsed body of a success', async () => {
    answering(json({ markedSpam: 3 }))

    expect(await sendJson('/api/users/7/block', { body: {} })).toEqual({
      ok: true,
      status: 200,
      body: { markedSpam: 3 },
    })
  })

  it('hands back a refusal with its body, for refusalMessage to read', async () => {
    answering(json({ errors: [{ message: 'Write a message first.' }] }, 400))

    expect(await sendJson('/api/managers/help-request', { body: {} })).toEqual({
      ok: false,
      status: 400,
      body: { errors: [{ message: 'Write a message first.' }] },
    })
  })

  /**
   * What the email preview reads off before it renders: a proxy's HTML error
   * page carrying a 200 answers `ok` with no body at all.
   */
  it('hands back a success whose body is not JSON with no body', async () => {
    answering(new Response('<html>ok</html>', { status: 200 }))

    expect(await sendJson('/api/clients/4/email-preview', { body: {} })).toEqual({
      ok: true,
      status: 200,
      body: null,
    })
  })

  it('leaves a refusal whose body is not JSON with no body, not a throw', async () => {
    answering(new Response('<html>502 Bad Gateway</html>', { status: 502 }))

    expect(await sendJson('/api/managers/help-request', { body: {} })).toEqual({
      ok: false,
      status: 502,
      body: null,
    })
  })

  /** `status: 0` is what lets a caller say "we could not reach the server". */
  it('answers status 0 when the request never reached the server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )

    expect(await sendJson('/api/managers/help-request', { body: {} })).toEqual({
      ok: false,
      status: 0,
      body: null,
    })
  })
})
