import type { PayloadRequest } from 'payload'

import { describe, expect, it } from 'vitest'

import { defaultFromQueryParam, idFromQueryParam } from '@/fields/queryParamDefaults'

const req = (
  query: Record<string, unknown>,
  payloadAPI: PayloadRequest['payloadAPI'] = 'local',
) => ({
  req: { payloadAPI, query },
})

describe('idFromQueryParam', () => {
  const parent = idFromQueryParam('parent')

  it('reads the id from the param named for the field', () => {
    expect(parent(req({ parent: '1002002' }))).toBe(1002002)
  })

  it.each(['abc', '0', '-3', '1.5', '1e3', ' 7', '', '007', '99999999999999999999'])(
    'ignores the malformed id %j',
    (value) => {
      expect(parent(req({ parent: value }))).toBeUndefined()
    },
  )

  it('ignores a repeated or nested param', () => {
    expect(parent(req({ parent: ['1'] }))).toBeUndefined()
    expect(parent(req({ parent: { id: '1' } }))).toBeUndefined()
  })

  it('ignores an id past the id column', () => {
    expect(parent(req({ parent: '2147483647' }))).toBe(2147483647)
    expect(parent(req({ parent: '2147483648' }))).toBeUndefined()
  })

  it('ignores a missing param and other params', () => {
    expect(parent(req({}))).toBeUndefined()
    expect(parent(req({ level: '5' }))).toBeUndefined()
  })

  it.each(['REST', 'GraphQL'] as const)('ignores the query on a %s request', (api) => {
    expect(parent(req({ parent: '5' }, api))).toBeUndefined()
  })
})

describe('defaultFromQueryParam', () => {
  const level = defaultFromQueryParam(
    'level',
    [{ value: 'country' }, { value: 'venue' }],
    'country',
  )

  it('reads a listed option', () => {
    expect(level(req({ level: 'venue' }))).toBe('venue')
  })

  it('falls back on an unlisted option, a missing param and other params', () => {
    expect(level(req({ level: 'galaxy' }))).toBe('country')
    expect(level(req({}))).toBe('country')
    expect(level(req({ parent: 'venue' }))).toBe('country')
  })

  it('ignores a repeated param', () => {
    expect(level(req({ level: ['venue'] }))).toBe('country')
  })

  it.each(['REST', 'GraphQL'] as const)('ignores the query on a %s request', (api) => {
    expect(level(req({ level: 'venue' }, api))).toBe('country')
  })
})
