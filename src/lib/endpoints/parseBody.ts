import type { ParseQueryResult } from './parseQuery'
import type { PayloadRequest } from 'payload'

import { z } from 'zod'

import { errorResponse } from './errorResponse'

/**
 * Validate a JSON request body against a Zod `schema` — the POST counterpart to
 * {@link parseQuery}. Payload leaves `req.data` unpopulated on a custom endpoint,
 * so the body comes from `await req.json()`, with a `400` on unparseable JSON.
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
): Promise<ParseQueryResult<z.infer<S>>> {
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
  return { ok: true, data: parsed.data }
}
