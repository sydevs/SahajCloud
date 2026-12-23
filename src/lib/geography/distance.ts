/** A point on the globe, in degrees. */
export interface Point {
  latitude: number
  longitude: number
}

/**
 * Great-circle distance in kilometres, by the haversine formula. shortcut: hand-rolled for its
 * town checks; reach for `@turf/distance` if a geodesic need beyond a distance appears.
 */
export function distanceKm(a: Point, b: Point): number {
  const rad = (deg: number) => (deg * Math.PI) / 180
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}
