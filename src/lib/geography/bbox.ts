/**
 * Boxes `[west, south, east, north]`, as Mapbox answers them and a region's `bbox` stores them.
 * ⚠ A box over the antimeridian has its west east of its east; this is the one module that
 * reads that convention. Hand-rolled: mapbox-gl's `LngLatBounds.contains` is browser-only and
 * reads such a box inside out (3.24).
 */

import type { RegionBbox } from '@/payload-types'

const METRES_PER_DEGREE = 111_320
// A box narrower than this scopes a place search to a dot, where nothing is ever found.
const MIN_SIDE_METRES = 1000

const metresPerLngDegree = (latitude: number) =>
  METRES_PER_DEGREE * Math.cos((latitude * Math.PI) / 180)
const round = (n: number) => Math.round(n * 1e6) / 1e6
const box = (west: number, south: number, east: number, north: number): RegionBbox => [
  round(Math.max(-180, west)),
  round(Math.max(-90, south)),
  round(Math.min(180, east)),
  round(Math.min(90, north)),
]

/**
 * The box grown about its centre until each side is at least 1 km, rounded to about 0.1 m; the
 * same box where it already is. ⚠ A box over the antimeridian (west exceeds east) is left as it
 * is: none is that small. shortcut: a box clamped at a pole or the antimeridian stays under 1 km
 * there, until a region sits at one.
 */
export function withMinimumSide(bbox: RegionBbox): RegionBbox {
  if (!bbox) return null
  const [west, south, east, north] = bbox
  if (west > east) return bbox
  const growLat = Math.max(0, MIN_SIDE_METRES / METRES_PER_DEGREE - (north - south)) / 2
  const growLng =
    Math.max(0, MIN_SIDE_METRES / metresPerLngDegree((south + north) / 2) - (east - west)) / 2
  if (!growLat && !growLng) return bbox
  return box(west - growLng, south - growLat, east + growLng, north + growLat)
}

/** Whether a point lies in a box, one that crosses the antimeridian included. */
export function withinBox(
  { latitude, longitude }: { latitude: number; longitude: number },
  [west, south, east, north]: NonNullable<RegionBbox>,
): boolean {
  if (latitude < south || latitude > north) return false
  return west <= east
    ? longitude >= west && longitude <= east
    : longitude >= west || longitude <= east
}

/**
 * The box round a manual region's circle, at least 1 km a side. Null until the point and radius
 * are all set. Hand-rolled: four lines of arithmetic want no geodesy dependency.
 */
export function circleBbox(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
  radius: number | null | undefined,
): RegionBbox {
  if (latitude == null || longitude == null || radius == null || radius < 0) return null
  const dLat = radius / METRES_PER_DEGREE
  const dLng = radius / metresPerLngDegree(latitude)
  // Every longitude. The clamps alone answer a narrow box away from the prime
  // meridian: longitude 179.99 with dLng 180 gives west -0.01, not -180.
  if (dLng >= 180) return box(-180, latitude - dLat, 180, latitude + dLat)
  // shortcut: a circle over the antimeridian is cut at it, until a manual region sits there.
  return withMinimumSide(box(longitude - dLng, latitude - dLat, longitude + dLng, latitude + dLat))
}
