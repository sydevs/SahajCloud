/**
 * Which stored keys `POST /api/clients/:id/forget-page` drops for one map page: the same page on
 * either host twin, any trailing slash, and never the setup page.
 */
import { describe, expect, it } from 'vitest'

import { keysForPage } from '@/collections/Clients/endpoints/forgetPage'

const SITE = { domain: 'sahajayoga.ca', page: '/classes' }

describe('keysForPage', () => {
  const record = {
    'https://sahajayoga.ca/fr/cours': {},
    'https://www.sahajayoga.ca/fr/cours/': {},
    'https://sahajayoga.ca/fr/cours/paris': {},
    'https://sahajayoga.ca/classes': {},
  }

  it('takes every key naming the page on this site', () => {
    expect(keysForPage(record, 'https://sahajayoga.ca/fr/cours', SITE)).toEqual([
      'https://sahajayoga.ca/fr/cours',
      'https://www.sahajayoga.ca/fr/cours/',
    ])
  })

  it('never takes the setup page, nor a page on another site', () => {
    expect(keysForPage(record, 'https://sahajayoga.ca/classes/', SITE)).toEqual([])
    expect(keysForPage(record, 'https://elsewhere.org/fr/cours', SITE)).toEqual([])
  })
})
