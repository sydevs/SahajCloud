/**
 * `updateEventWithoutValidation` passes `unpublishAllLocales`, the one argument that skips
 * validation of stored data while still writing the main row (#842).
 *
 * On a collection setting `versions.drafts.localizeStatus`, that same argument also writes
 * `_status: 'draft'` for every locale, gated on nothing else
 * (`payload/dist/collections/operations/utilities/update.js`). The root
 * `experimental.localizeStatus` flag is on, so Events leaving the per-collection flag unset
 * is all that keeps a registration, a vote and the nightly sweep from unpublishing.
 *
 * The `⚠` comment on `versions` in `Events.ts` says this. Only this asserts it.
 */
import { hasLocalizeStatusEnabled } from 'payload/shared'
import { describe, expect, it } from 'vitest'

import { Events } from '@/collections/Events/Events'

describe('Events bookkeeping writes cannot unpublish', () => {
  it('leaves localizeStatus off, so unpublishAllLocales only scopes validation', () => {
    expect(hasLocalizeStatusEnabled(Events)).toBe(false)
  })
})
