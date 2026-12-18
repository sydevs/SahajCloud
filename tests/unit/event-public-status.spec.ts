import { describe, expect, it } from 'vitest'

import { publicStatusOf } from '@/collections/Events/lifecycle/publicStatus'
import { VERIFICATION_STAGES } from '@/lib/eventVerification/stages'

describe('publicStatusOf', () => {
  it('calls every published class public, whatever its stage, except a finished one', () => {
    for (const verificationStage of VERIFICATION_STAGES) {
      expect(publicStatusOf({ _status: 'published', verificationStage })).toBe(
        verificationStage === 'finished' ? 'finished' : 'public',
      )
    }
  })

  it('says why an unpublished class is hidden', () => {
    const reasons = Object.fromEntries(
      VERIFICATION_STAGES.map((verificationStage) => [
        verificationStage,
        publicStatusOf({ _status: 'draft', verificationStage }),
      ]),
    )
    expect(reasons).toEqual({
      unverified: 'draft',
      denied: 'denied',
      verified: 'draft',
      reminded: 'draft',
      escalated: 'draft',
      urgent: 'draft',
      expired: 'expired',
      finished: 'finished',
    })
  })

  it('puts the trash ahead of everything', () => {
    expect(
      publicStatusOf({
        _status: 'published',
        deletedAt: '2026-12-01T00:00:00.000Z',
        verificationStage: 'finished',
      }),
    ).toBe('trashed')
  })
})
