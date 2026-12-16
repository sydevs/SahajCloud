import type { PayloadRequest, SelectType } from 'payload'

import { andWhere } from '@/collections/Events/lifecycle/finished'
import { drawnOnMapWhere } from '@/lib/events/mapVisibility'
import type { LocaleCode } from '@/lib/locales'
import type { Event } from '@/payload-types'
import { asTrustedReq } from '@/plugins/usage/hooks'

/**
 * Every class the map draws at `regionIds`, for a reader that needs all of them.
 *
 * Unpaginated, because a truncated answer is worse than a slow one and the whole corpus is ~520
 * classes. Forwarded **trusted** with `overrideAccess: false`: the caller's published-only access
 * still applies, and the corpus bound is ours rather than the caller's (#889).
 *
 * ⚠ **That bypass is why the predicate is named here.** `excludeFinishedEvents` stands down for a
 * trusted req, so leaving it to the hook would answer finished classes.
 */
export async function currentClassesIn(
  req: PayloadRequest,
  regionIds: readonly number[],
  select: SelectType,
  locale?: LocaleCode,
): Promise<Event[]> {
  const { docs } = await req.payload.find({
    collection: 'events',
    where: andWhere({ region: { in: regionIds } }, drawnOnMapWhere(new Date())),
    pagination: false,
    // Stable ordering, so a page's body is byte-identical on every request and the edge cache is
    // worth having. The stored English `label`: the title is computed per reader and cannot sort.
    sort: 'label',
    depth: 0,
    select,
    ...(locale && { locale }),
    overrideAccess: false,
    req: asTrustedReq(req),
  })
  return docs as Event[]
}

/** The languages any of `classes` is offered in. */
export function languagesOf(classes: readonly Pick<Event, 'languages'>[]): Set<string> {
  return new Set(classes.flatMap(({ languages }) => languages ?? []))
}
