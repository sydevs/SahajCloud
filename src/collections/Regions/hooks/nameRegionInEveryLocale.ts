import type { CollectionAfterChangeHook } from 'payload'

import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'
import type { Region } from '@/payload-types'

import { nameRegion, renameRegion } from '../nameRegion'

/**
 * afterChange: name a region in every locale when it is created or gets a new place, from the
 * answer `fillRegionPoint` fetched for the same save, and carry an English rename to every locale
 * still holding the old name (`renameRegion`). A name changed in another locale is that
 * locale's own.
 */
export const nameRegionInEveryLocale: CollectionAfterChangeHook<Region> = async ({
  data,
  doc,
  operation,
  previousDoc,
  req,
}) => {
  // A `locale: 'all'` write reads back every locale's name, and is no rename in one of them.
  if (typeof doc.name !== 'string' || !doc.name) return doc
  const locale = req.locale && isValidLocale(req.locale) ? req.locale : DEFAULT_LOCALE

  const placeChanged = data.mapboxId !== undefined && data.mapboxId !== previousDoc?.mapboxId
  if (operation === 'create' || placeChanged) {
    await nameRegion({ req, region: doc, sourceLocale: locale, source: doc.name })
  } else if (locale === DEFAULT_LOCALE && previousDoc?.name && previousDoc.name !== doc.name) {
    await renameRegion({ req, id: doc.id, from: previousDoc.name, to: doc.name })
  }
  return doc
}
