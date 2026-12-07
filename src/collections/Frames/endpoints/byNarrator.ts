import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

import { requireCollectionPermission } from '@/lib/endpoints'
import { docsResponse, errorResponseDoc, pathIdParam } from '@/lib/openapi/operations'
import { asTrustedReq } from '@/plugins/usage/hooks'

const paramsSchema = z.object({
  narratorId: z.string().min(1),
})

const FRAMES_LIMIT = 100

const openapi = {
  tags: ['Meditation Frames'],
  summary: 'Retrieve frames for a narrator',
  description:
    'Use this to choose the visuals for a guided meditation: it lists the frames that ' +
    `match the narrator's gender, images first. Returns up to ${FRAMES_LIMIT}.`,
  operationId: 'framesByNarrator',
  parameters: [pathIdParam('narratorId', 'Narrator ID.')],
  responses: {
    '200': docsResponse(
      '#/components/schemas/MeditationFrame',
      'Frames for the narrator, images first.',
      { paginated: true },
    ),
    '400': errorResponseDoc('Invalid narrator ID.'),
    '403': errorResponseDoc('Caller cannot read frames.'),
    '404': errorResponseDoc('Narrator not found.'),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/frames/by-narrator/:narratorId
 *
 * Returns frames filtered by the narrator's gender (imageSet).
 * Sort by mimeType to show images before videos (image/* < video/*).
 *
 * Access: gated on `frames` read permission, so anyone who can read frames may
 * use it — admins, managers whose project includes frames (the admin
 * FrameInserter caller), and published web/app API clients pass; unauthenticated
 * callers and clients without frames access (e.g. sahaj-atlas) get 403. The
 * narrator/frames reads run with `overrideAccess: false` + the caller's `req`
 * so the access plugin enforces per-project scoping and usage tracking fires for
 * clients. Without the gate the Local-API default `overrideAccess: true` would
 * let anyone — including unauthenticated requests — read narrator + frames data.
 */
export const framesByNarrator: Endpoint = {
  path: '/by-narrator/:narratorId',
  method: 'get',
  custom: { openapi },
  handler: async (req) => {
    // Gate first so param-validation details don't leak to callers who can't
    // read frames. The permission alone, because `requireActiveManager` would
    // refuse the API clients the docblock above admits.
    const denied = requireCollectionPermission({
      req,
      collection: 'frames',
      operation: 'read',
      forbidden: 'You are not allowed to perform this action.',
    })
    if (denied) return denied

    const parsed = paramsSchema.safeParse({
      narratorId: req.routeParams?.narratorId,
    })

    if (!parsed.success) {
      return Response.json({ errors: parsed.error.issues }, { status: 400 })
    }

    const { narratorId } = parsed.data

    // Forward the caller's req with `overrideAccess: false` so the access plugin
    // enforces read access on narrators + frames. Wrapped via `asTrustedReq` so
    // the client query-param validation (which requires `select`) is skipped —
    // the query below is constructed server-side, not from client params.
    const trustedReq = asTrustedReq(req)

    // Look up narrator to get gender (findByID throws NotFound on invalid ID)
    let narrator
    try {
      narrator = await req.payload.findByID({
        collection: 'narrators',
        id: narratorId,
        depth: 0,
        overrideAccess: false,
        req: trustedReq,
      })
    } catch {
      return Response.json({ errors: [{ message: 'Narrator not found' }] }, { status: 404 })
    }

    // Get frames filtered by narrator's gender (imageSet)
    // Sort by mimeType to show images before videos (image/* < video/*).
    // depth: 1 hydrates `subtleSystemNode` so the FrameInserter can group by slug.
    const frames = await req.payload.find({
      collection: 'frames',
      where: { imageSet: { equals: narrator.gender } },
      sort: 'mimeType',
      limit: FRAMES_LIMIT,
      depth: 1,
      overrideAccess: false,
      req: trustedReq,
    })

    return Response.json(frames)
  },
}
