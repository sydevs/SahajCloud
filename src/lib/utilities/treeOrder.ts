/** One row of a self-referential collection, as a tree reads it. */
export type TreeRow = { id: number; parentId: number | null }

export type TreePlacement = {
  /** The row's position in the list handed in, which its cells are indexed by. */
  index: number
  /** Ancestors within the list, root first, so its length is the row's depth. */
  ancestorIds: number[]
  hasChildren: boolean
}

/**
 * Each row's children, and the rows with no parent in the list.
 *
 * Such a row is a root: its parent is the document the list hangs from, or one
 * the reader may not see. Siblings keep the order they arrive in, so the
 * caller's query sorts them.
 */
export function groupByParent<Row extends TreeRow>(
  rows: readonly Row[],
): { childrenByParent: Map<number, Row[]>; roots: Row[] } {
  const ids = new Set(rows.map(({ id }) => id))
  const childrenByParent = new Map<number, Row[]>()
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
  const place = ({ id, index }: { id: number; index: number }, ancestorIds: number[]) => {
    if (seen.has(index)) return
    seen.add(index)
    const children = childrenByParent.get(id) ?? []
    placed.push({
      index,
      ancestorIds,
      hasChildren: children.some((child) => !seen.has(child.index)),
    })
    children.forEach((child) => place(child, [...ancestorIds, id]))
  }

  roots.forEach((row) => place(row, []))
  indexed.forEach((row) => place(row, []))
  return placed
}
