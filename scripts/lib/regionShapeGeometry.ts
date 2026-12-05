import { featureCollection } from '@turf/helpers'
import { simplify } from '@turf/simplify'
import { truncate } from '@turf/truncate'
import { union } from '@turf/union'

import type { RegionShape } from '../../src/collections/Regions/regionShape'

/** A Natural Earth feature as the geometry half needs it: an area with whatever properties. */
export interface Area {
  type: 'Feature'
  geometry: RegionShape
  properties: Record<string, unknown> | null
}

/**
 * Simplification tolerance in degrees. A state is outlined close up, a country is a
 * backdrop, so a country can lose far more detail.
 */
const TOLERANCE = { country: 0.04, region: 0.006 } as const

/** What one shape may weigh as JSON. The widget fetches these on a page view. */
export const SHAPE_BUDGET_BYTES = 120 * 1024

const sameXY = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1]

/** Rounding to 3 decimals repeats positions, and simplifying can leave a ring too short to be one. */
function cleanRing(ring: number[][]): number[][] | null {
  const kept = ring.filter((position, i) => i === 0 || !sameXY(position, ring[i - 1] as number[]))
  return kept.length >= 4 ? kept : null
}

function cleanPolygon(rings: number[][][]): number[][][] | null {
  const [outer, ...holes] = rings.map(cleanRing)
  if (!outer) return null
  return [outer, ...holes.filter((hole): hole is number[][] => hole !== null)]
}

function toShape(geometry: RegionShape): RegionShape | null {
  const polygons = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates)
    .map(cleanPolygon)
    .filter((polygon): polygon is number[][][] => polygon !== null)
  if (polygons.length === 0) return null
  return polygons.length === 1
    ? { type: 'Polygon', coordinates: polygons[0] as number[][][] }
    : { type: 'MultiPolygon', coordinates: polygons }
}

/** Merges the features into one area, a MultiPolygon where they do not touch. */
export function dissolve(features: Area[]): Area | null {
  if (features.length === 0) return null
  if (features.length === 1) return features[0] as Area
  return union(featureCollection(features.map((f) => ({ ...f, properties: {} })))) as Area | null
}

export interface BuiltShape {
  shape: RegionShape
  polygons: number
  bytes: number
  /** Doublings of the tolerance it took to fit the budget; 0 for most. */
  coarsened: number
}

/** One bare geometry from the features of a country or state: dissolved, simplified, rounded to 3 decimals. */
export function buildShape(
  features: Area[],
  level: 'country' | 'region',
  budget = SHAPE_BUDGET_BYTES,
): BuiltShape | null {
  const area = dissolve(features)
  if (!area) return null
  let tolerance: number = TOLERANCE[level]
  for (let coarsened = 0; coarsened < 8; coarsened++, tolerance *= 2) {
    const reduced = truncate(simplify(area, { tolerance, highQuality: true }), { precision: 3 })
    const shape = toShape(reduced.geometry as RegionShape)
    if (!shape) continue
    const bytes = JSON.stringify(shape).length
    if (bytes <= budget) {
      const polygons = shape.type === 'Polygon' ? 1 : shape.coordinates.length
      return { shape, polygons, bytes, coarsened }
    }
  }
  return null
}
