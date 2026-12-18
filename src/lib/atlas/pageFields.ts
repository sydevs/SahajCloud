import type { SelectType } from 'payload'

/**
 * The fields an atlas page shows: the one list `GET /api/atlas/seo` reads a page from, and the one
 * `stampContentChange` watches to date it (`GET /api/atlas/sitemap`'s `lastmod`, #1427). A field
 * added to a page is added here, and so is dated.
 */

/**
 * Fields a region's own read needs. `webPath` is virtual and derives from the document id alone,
 * so nothing extra has to be co-selected for it. Not `webUrl`: `GET /api/atlas/seo` resolves every
 * URL itself, through the same resolver its hook runs, so selecting it would resolve each one
 * twice (#1386).
 */
export const REGION_SELECT: SelectType = {
  name: true,
  slug: true,
  subtitle: true,
  level: true,
  // A move changes the page's path and breadcrumbs. A read derives both from the region tree, so
  // this only dates the move. The parents it leaves and joins are dated by
  // `stampParentsOnMove`.
  parent: true,
  webPath: true,
}

/**
 * Fields a listing card needs. `region` and `_status` back `webPath`; that field declares both, so
 * `virtualFieldsPlugin` keeps them present even when a caller selects it without them.
 */
export const EVENT_CARD_SELECT: SelectType = {
  title: true,
  eventType: true,
  address: true,
  inactive: true,
  schedule: true,
  region: true,
  languages: true,
  webPath: true,
}

/** An event's own page: the card plus what only that page renders. */
export const EVENT_SELECT: SelectType = {
  ...EVENT_CARD_SELECT,
  description: true,
  website: true,
  images: true,
  onlineUrl: true,
}
