import type { TextFieldSingleValidation } from 'payload'

import { describe, expect, it } from 'vitest'

import { eventTitleValidate } from '@/collections/Events/hooks/eventTitle'

/**
 * One language's title. A blank title is no row, read as the auto-title, so
 * the validator only refuses a link and composes Payload's text rules.
 */
type Options = Parameters<TextFieldSingleValidation>[1]

/**
 * Payload's own `text` validator reads `req.payload.config` and `req.t`, so the
 * stub has to carry them — this validator composes with it rather than
 * reimplementing its rules.
 */
const req = {
  payload: { config: { defaultMaxTextLength: 40000 } },
  t: (key: string) => key,
} as unknown as Options['req']

const opts = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ data, siblingData: data, required: true, req, ...extra }) as unknown as Options

const withAddress = { address: { venueName: 'Sunrise Hall', street: 'Hauptstr 1' } }
const online = { eventType: 'online', onlineUrl: 'https://meet.example.org/x' }

describe('eventTitleValidate', () => {
  it('lets a blank title through, which reads as the auto-title', () => {
    expect(eventTitleValidate('', opts(withAddress, { required: false }))).toBe(true)
    expect(eventTitleValidate(undefined, opts(online, { required: false }))).toBe(true)
  })

  it('rejects a link', () => {
    expect(eventTitleValidate('Meditation https://example.org', opts(withAddress))).toContain(
      'Remove the link',
    )
    expect(eventTitleValidate('Meditation www.example.org', opts(withAddress))).toContain(
      'Remove the link',
    )
  })

  it('still enforces the length cap it composes with', () => {
    // Supplying `validate` replaces Payload's default, so `maxLength` only
    // survives because this defers to it.
    const result = eventTitleValidate('x'.repeat(101), opts(withAddress, { maxLength: 100 }))
    expect(typeof result).toBe('string')
  })

  it('accepts an ordinary title', () => {
    expect(eventTitleValidate('Meditation for Night-Shift Nurses', opts(withAddress))).toBe(true)
  })
})
