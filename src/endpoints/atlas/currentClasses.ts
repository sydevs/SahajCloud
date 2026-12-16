import type { PayloadRequest, SelectType } from 'payload'

import { andWhere, notFinishedWhere } from '@/collections/Events/lifecycle/finished'
import type { Event } from '@/payload-types'
import { asTrustedReq } from '@/plugins/usage/hooks'

/**
 * Every class now running at `regionIds`, for a reader that needs all of them.
 *
 * Unpaginated, because a truncated answer is worse than a slow one and the whole corpus is ~520
 * classes. Forwarded **trusted** with `overrideAccess: false`: the caller's published-only access
 * still applies, and the corpus bound is ours rather than the caller's (#889).
 *
 * ⚠ **That bypass is why this ANDs `notFinishedWhere` itself.** `excludeFinishedEvents` stands
 * down for a trusted req, so leaving the filter to the hook would answer finished classes.
 */
export async function currentClassesIn(
  req: PayloadRequest,
  regionIds: readonly number[],
  select: SelectType,
): Promise<Event[]> {
  const { docs } = await req.payload.find({
    collection: 'events',
    where: andWhere({ region: { in: [...regionIds] } }, notFinishedWhere(new Date())),
    pagination: false,
    depth: 0,
    select,
    overrideAccess: false,
    req: asTrustedReq(req),
  })
  return docs as Event[]
}

/** The languages any of `classes` is offered in. */
export function languagesOf(classes: readonly Pick<Event, 'languages'>[]): Set<string> {
  return new Set(classes.flatMap(({ languages }) => languages ?? []))
}
