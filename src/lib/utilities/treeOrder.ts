/**
 * One row of a self-referential collection, as a tree reads it.
 *
 * An id is whatever the table draws as its `data-id`, so a caller whose rows
 * are not documents — an import's result lines — keys them by their own string.
 */
export type TreeRow = { id: number | string; parentId: number | string | null }

export type TreePlacement = {
  /** The row's position in the list handed in, which its cells are indexed by. */
  index: number
  /** Ancestors within the list, root first, so its length is the row's depth. */
  ancestorIds: (number | string)[]
  /** How many rows sit anywhere beneath this one. */
  descendantCount: number
}

/**
 * Each row's children, and the rows with no parent in the list.
 *
 * Such a row is a root: its parent is the document the list hangs from, one
 * the reader may not see, or a page the query did not reach. Siblings keep the
 * order they arrive in, so the caller's query sorts them.
 */
export function groupByParent<Row extends TreeRow>(
  rows: readonly Row[],
): { childrenByParent: Map<number | string, Row[]>; roots: Row[] } {
  const ids = new Set(rows.map(({ id }) => id))
  const childrenByParent = new Map<number | string, Row[]>()
  const roots: Row[] = []
  for (const row of rows) {
    if (row.parentId === null || !ids.has(row.parentId)) roots.push(row)
    else {
      const siblings = childrenByParent.get(row.parentId)
      if (siblings) siblings.push(row)
      else childrenByParent.set(row.parentId, [row])
    }
  }
  return { childrenByParent, roots }
}

/**
 * Place rows depth-first, each parent followed by its children.
 *
 * Rows in a loop of parents have no root, so each is placed at the top level
 * rather than lost. `pages` admits such a loop; a region cannot hold one, since
 * a parent is always a higher level (`Regions.ts`).
 */
export function treeOrder(rows: readonly TreeRow[]): TreePlacement[] {
  const indexed = rows.map((row, index) => ({ ...row, index }))
  const { childrenByParent, roots } = groupByParent(indexed)

  const placed: TreePlacement[] = []
  const seen = new Set<number>()
  const place = (
    { id, index }: { id: number | string; index: number },
    ancestorIds: (number | string)[],
  ) => {
    if (seen.has(index)) return
    seen.add(index)
    const placement = { index, ancestorIds, descendantCount: 0 }
    placed.push(placement)
    const before = placed.length
    childrenByParent.get(id)?.forEach((child) => place(child, [...ancestorIds, id]))
    placement.descendantCount = placed.length - before
  }

  roots.forEach((row) => place(row, []))
  indexed.forEach((row) => place(row, []))
  return placed
}
