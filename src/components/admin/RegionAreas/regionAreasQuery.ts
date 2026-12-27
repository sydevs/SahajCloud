import { AREA_LEVELS } from '@/collections/Regions/regionLevels'

/**
 * Every region and city beneath a region, at any depth: regions first, then
 * cities, each by name.
 *
 * A region's breadcrumb trail holds all of its ancestors and ends with itself,
 * so `breadcrumbs.doc` matches the whole subtree, and the region's own row with it.
 */
export const regionAreasQuery = (regionId: number | string) => ({
  depth: 0,
  pagination: false,
  select: { label: true, level: true, parent: true } as const,
  // `level` sorts in REGION_LEVEL_OPTIONS order, so regions lead.
  sort: ['level', 'label'],
  where: {
    'breadcrumbs.doc': { equals: regionId },
    id: { not_equals: regionId },
    level: { in: AREA_LEVELS },
  },
})
