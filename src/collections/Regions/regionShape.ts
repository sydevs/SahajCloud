/** A bare GeoJSON geometry, WGS84 `[lon, lat]`: the stored form of a region's `shape`. */
export type RegionShape =
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] }

const isPosition = (value: unknown): boolean =>
  Array.isArray(value) &&
  (value.length === 2 || value.length === 3) &&
  value.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  Math.abs(value[0] as number) <= 180 &&
  Math.abs(value[1] as number) <= 90

/** The first thing wrong with one polygon (a list of rings), or null. */
const polygonProblem = (rings: unknown, where: string): string | null => {
  if (!Array.isArray(rings) || rings.length === 0) return `${where} needs at least one ring.`
  for (const [ringIndex, ring] of rings.entries()) {
    const at = `${where}, ring ${ringIndex + 1}`
    if (!Array.isArray(ring) || ring.length < 4) {
      return `${at} needs at least four positions.`
    }
    if (!ring.every(isPosition)) {
      return `${at} has a position that is not [longitude, latitude] within ±180 / ±90.`
    }
    const first = ring[0] as number[]
    const last = ring[ring.length - 1] as number[]
    if (first[0] !== last[0] || first[1] !== last[1]) {
      return `${at} is not closed: its last position must repeat its first.`
    }
  }
  return null
}

/** What is wrong with a stored shape, as a message for the editor, or null when it is fine. */
export function regionShapeProblem(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) {
    return 'The shape must be a GeoJSON geometry object, not a Feature or a list.'
  }
  const { type, coordinates } = value as { type?: unknown; coordinates?: unknown }
  if (type === undefined && coordinates === undefined && Object.keys(value).length === 0) {
    return null
  }
  if (type === 'Polygon') return polygonProblem(coordinates, 'The polygon')
  if (type === 'MultiPolygon') {
    if (!Array.isArray(coordinates) || coordinates.length === 0) {
      return 'The MultiPolygon needs at least one polygon.'
    }
    for (const [index, polygon] of coordinates.entries()) {
      const problem = polygonProblem(polygon, `Polygon ${index + 1}`)
      if (problem) return problem
    }
    return null
  }
  return 'The geometry type must be Polygon or MultiPolygon (a bare geometry, not a Feature).'
}
