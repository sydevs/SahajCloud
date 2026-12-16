import { describe, expect, it } from 'vitest'

import { treeOrder, type TreeRow } from '@/components/admin/TreeTable/treeOrder'

const row = (id: number, parentId: number | null = null): TreeRow => ({ id, parentId })

/** Each placement as `id@depth`, in the order drawn. */
const drawn = (rows: TreeRow[]) =>
  treeOrder(rows).map(({ index, ancestorIds }) => `${rows[index].id}@${ancestorIds.length}`)

describe('treeOrder', () => {
  it('follows each parent with its children, siblings in the order given', () => {
    // As the Regions & Cities tab reads them: every region, then every city.
    expect(drawn([row(1), row(2), row(11, 1), row(21, 2), row(12, 1)])).toEqual([
      '1@0',
      '11@1',
      '12@1',
      '2@0',
      '21@1',
    ])
  })

  it('nests past one level, and names every ancestor, root first', () => {
    const rows = [row(3, 2), row(2, 1), row(1)]
    expect(drawn(rows)).toEqual(['1@0', '2@1', '3@2'])
    expect(treeOrder(rows).at(-1)?.ancestorIds).toEqual([1, 2])
  })

  it('draws a row whose parent is not in the list at the top level', () => {
    expect(drawn([row(1, 99), row(11, 1)])).toEqual(['1@0', '11@1'])
  })

  it('marks only the rows with children', () => {
    const placed = treeOrder([row(1), row(2), row(11, 1)])
    expect(placed.map(({ hasChildren }) => hasChildren)).toEqual([true, false, false])
  })

  it('keeps every row of a loop of parents, once each', () => {
    expect(drawn([row(1), row(2, 3), row(3, 2), row(4, 4)])).toEqual(['1@0', '2@0', '3@1', '4@0'])
  })
})
