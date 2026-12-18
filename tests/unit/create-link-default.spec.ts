import { describe, expect, it } from 'vitest'

import { createLinkDefault } from '@/fields/createLinkDefault'

const ask = (
  defaultValue: ReturnType<typeof createLinkDefault>,
  query: Record<string, unknown>,
  payloadAPI: 'GraphQL' | 'local' | 'REST' = 'local',
) => defaultValue({ req: { payloadAPI, query } as never })

describe('createLinkDefault', () => {
  const parent = createLinkDefault('parent', { kind: 'relationship' })
  const level = createLinkDefault(
    'level',
    { kind: 'select', options: [{ value: 'country' }, { value: 'venue' }] },
    'country',
  )

  it('reads a relationship id from the param named for the field', () => {
    expect(ask(parent, { parent: '1002002' })).toBe(1002002)
  })

  it('reads a listed select option', () => {
    expect(ask(level, { level: 'venue' })).toBe('venue')
  })

  it('falls back on an unlisted option', () => {
    expect(ask(level, { level: 'galaxy' })).toBe('country')
  })

  it.each(['abc', '0', '-3', '1.5', '1e3', ' 7', '', '99999999999999999999'])(
    'ignores the malformed id %j',
    (value) => {
      expect(ask(parent, { parent: value })).toBeUndefined()
    },
  )

  it('ignores a repeated or nested param', () => {
    expect(ask(parent, { parent: ['1'] })).toBeUndefined()
    expect(ask(parent, { parent: { id: '1' } })).toBeUndefined()
  })

  it('falls back when the param is absent, and ignores other params', () => {
    expect(ask(parent, {})).toBeUndefined()
    expect(ask(level, { parent: '5' })).toBe('country')
  })

  it('ignores the query on a REST create', () => {
    expect(ask(parent, { parent: '5' }, 'REST')).toBeUndefined()
    expect(ask(level, { level: 'venue' }, 'REST')).toBe('country')
  })
})
