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
 * Place rows depth-first, each parent followed by its children. Siblings keep
 * the order they arrive in, so the caller's query sorts them.
 *
 * A row whose parent is not in the list is a root: the parent is the document
 * the list hangs from, or one the reader may not see. Rows in a loop of parents
 * have no root, so each is placed at the top level rather than lost.
 */
export function treeOrder(rows: readonly TreeRow[]): TreePlacement[] {
  const ids = new Set(rows.map(({ id }) => id))
  const roots: number[] = []
  const childIndexes = new Map<number, number[]>()
  rows.forEach(({ parentId }, index) => {
    if (parentId === null || !ids.has(parentId)) roots.push(index)
    else {
      const siblings = childIndexes.get(parentId)
      if (siblings) siblings.push(index)
      else childIndexes.set(parentId, [index])
    }
  })

  const placed: TreePlacement[] = []
  const seen = new Set<number>()
  const place = (index: number, ancestorIds: number[]) => {
    if (seen.has(index)) return
    seen.add(index)
    const { id } = rows[index]
    const children = childIndexes.get(id) ?? []
    placed.push({
      index,
      ancestorIds,
      hasChildren: children.some((child) => !seen.has(child)),
    })
    children.forEach((child) => place(child, [...ancestorIds, id]))
  }

  roots.forEach((index) => place(index, []))
  rows.forEach((_, index) => place(index, []))
  return placed
}
