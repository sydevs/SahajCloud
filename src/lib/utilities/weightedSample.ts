/**
 * Select up to `limit` items from `items` using weighted random sampling
 * without replacement. Each item's probability is proportional to its weight.
 *
 * - A weight ≤ 0 is never sampled while any positive-weight item remains.
 * - With every remaining weight at 0, selection falls back to uniform, so the
 *   sampler still fills up to `limit`.
 * - `limit >= items.length` returns everything, still in weighted order, which
 *   upstream uses for consistent UI rendering.
 */
export function weightedSample<T>(
  items: readonly T[],
  limit: number,
  getWeight: (item: T) => number,
  random: () => number = Math.random,
): T[] {
  if (limit <= 0 || items.length === 0) return []

  const pool = items.map((item) => ({
    item,
    weight: Math.max(0, getWeight(item)),
  }))
  const selected: T[] = []
  const count = Math.min(limit, pool.length)

  for (let i = 0; i < count; i++) {
    const totalWeight = pool.reduce((sum, entry) => sum + entry.weight, 0)
    let pickIndex: number

    if (totalWeight <= 0) {
      pickIndex = Math.floor(random() * pool.length)
    } else {
      const target = random() * totalWeight
      let cumulative = 0
      pickIndex = pool.length - 1
      for (let j = 0; j < pool.length; j++) {
        cumulative += pool[j].weight
        if (target < cumulative) {
          pickIndex = j
          break
        }
      }
    }

    selected.push(pool[pickIndex].item)
    pool.splice(pickIndex, 1)
  }

  return selected
}
