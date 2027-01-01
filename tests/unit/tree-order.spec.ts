import { describe, expect, it } from 'vitest'

import { treeOrder, type TreeRow } from '@/lib/utilities/treeOrder'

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

  it('takes its sibling order from the list, which the query sorted', () => {
    // The same three rows, sorted the other way by the list's own column sort.
    expect(drawn([row(1), row(12, 1), row(11, 1)])).toEqual(['1@0', '12@1', '11@1'])
  })

  it('nests rows the table keys by its own strings, as an import\u2019s lines are', () => {
    const lines = [
      { id: 'region-5', parentId: null },
      { id: 'draft-2', parentId: 'region-5' },
      { id: 'no-city', parentId: null },
      { id: 'error-3', parentId: 'no-city' },
    ]
    expect(
      treeOrder(lines).map(({ index, ancestorIds }) => [lines[index].id, ancestorIds]),
    ).toEqual([
      ['region-5', []],
      ['draft-2', ['region-5']],
      ['no-city', []],
      ['error-3', ['no-city']],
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

  it('counts every row beneath each, at any depth', () => {
    const placed = treeOrder([row(1), row(2), row(11, 1), row(111, 11)])
    expect(placed.map(({ descendantCount }) => descendantCount)).toEqual([2, 1, 0, 0])
  })

  it('keeps every row of a loop of parents, once each', () => {
    expect(drawn([row(1), row(2, 3), row(3, 2), row(4, 4)])).toEqual(['1@0', '2@0', '3@1', '4@0'])
  })
})
