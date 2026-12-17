import type { PayloadRequest } from 'payload'

import { z } from 'zod'

import { errorResponse } from './errorResponse'

/**
 * Result of {@link parseBody}: `parseQuery`'s discriminated union, plus the body as
 * JSON parsed it. A schema that recovers from a bad field — `.catch()` — hands the
 * handler the recovery and not what it recovered from, so a handler that must tell
 * a field it refused from a field nobody sent reads `raw`.
 */
type ParseBodyResult<T> = { ok: true; data: T; raw: unknown } | { ok: false; response: Response }

/**
 * Validate a JSON request body against a Zod `schema` — the POST counterpart to
 * `parseQuery`. Custom Payload endpoints don't get `req.data` populated, so
 * this reads the body via `await req.json()` (returning a `400` on unparseable
 * JSON) and then runs the same `safeParse → 400` envelope:
 *
 * ```typescript
 * const parsed = await parseBody(req, bodySchema)
 * if (!parsed.ok) return parsed.response
 * const { email } = parsed.data
 * ```
 */
export async function parseBody<S extends z.ZodTypeAny>(
  req: PayloadRequest,
  schema: S,
): Promise<ParseBodyResult<z.infer<S>>> {
  let body: unknown
  try {
    body = await req.json?.()
  } catch {
    return {
      ok: false,
      response: errorResponse('Request body must be valid JSON.', 400),
    }
  }

  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return { ok: false, response: Response.json({ errors: parsed.error.issues }, { status: 400 }) }
  }
  return { ok: true, data: parsed.data, raw: body }
}
