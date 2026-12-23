import { Temporal } from '@js-temporal/polyfill'
import { describe, expect, it } from 'vitest'

import type { GeocodedLocation } from '@/lib/mapbox/geocoder'
import type { Centre } from '@/plugins/eventImport/sycenters/api'
import {
  centreEventData,
  htmlToText,
  httpUrl,
  meetsAsCentre,
} from '@/plugins/eventImport/sycenters/eventData'
import { INDIA_STATES } from '@/plugins/eventImport/sycenters/india'

const MAHARASHTRA = INDIA_STATES.Maharashtra!

const centre = (overrides: Partial<Centre> = {}): Centre => ({
  id: 485,
  name: 'Pune:Pratishthan (Main Center)',
  country: 'India',
  state: 'Maharashtra',
  district: 'Pune',
  city: 'Pune',
  address: 'Shri Mataji Nirmaladevi Museum, NDA Road, Pune\r\nश्री माताजी निर्मलादेवी संग्रहालय',
  time_day: 'SATURDAY',
  time_hour: 1830,
  lat: 18.48915,
  lng: 73.77955,
  updated_at: '2026-12-13T15:07:20.000000Z',
  contact_1_name: 'Shri Shrijay Nimbalkar',
  contact_1_phone: '9511688330',
  contact_1_email: null,
  description: '<p><strong>To reach:</strong> NDA road &amp; left.</p><p>Don’t go to Warje.</p>',
  website: 'www.pratishthanpune.in',
  translation: null,
  ...overrides,
})

const location: GeocodedLocation = {
  mapboxId: 'manual-x',
  featureType: 'place',
  latitude: 18.48915,
  longitude: 73.77955,
  placeName: 'Pune',
  placeId: 'place.pune',
  postcode: null,
  stateId: 'region.mh',
  state: { name: 'Maharashtra', isoCode: 'IN-MH' },
  countryId: 'country.in',
  matchCode: null,
  fullAddress: null,
}

// A Monday, so the class's first Saturday is five days on.
const today = Temporal.PlainDate.from('2026-12-21')

function build(overrides: Partial<Centre> = {}, keepSchedule = false) {
  const result = centreEventData({
    centre: centre(overrides),
    state: MAHARASHTRA,
    location,
    timezone: 'Asia/Kolkata',
    today,
    keepSchedule,
  })
  if (!result.ok) throw new Error(result.error)
  return result.data as Record<string, any>
}

describe('centreEventData', () => {
  it('lists a weekly class from the next meeting day, at the centre’s own time', () => {
    const { schedule } = build()
    expect(schedule).toEqual({
      // Saturday 26 December, 18:30 in Kolkata.
      firstDate: '2026-12-26T13:00:00.000Z',
      firstDate_tz: 'Asia/Kolkata',
      recurrenceType: 'WEEKLY',
      interval: 1,
      weekdays: ['SA'],
    })
  })

  it('leaves the schedule out when the stored one already meets that way', () => {
    expect(build({}, true)).not.toHaveProperty('schedule')
  })

  it('refuses a centre with no meeting day or time', () => {
    for (const overrides of [{ time_day: null }, { time_hour: 2460 }]) {
      const result = centreEventData({
        centre: centre(overrides),
        state: MAHARASHTRA,
        location,
        timezone: 'Asia/Kolkata',
        today,
      })
      expect(result.ok).toBe(false)
    }
  })

  it('takes the local language from the translation, else from the state', () => {
    expect(build().languages).toEqual(['en', 'mr'])
    const translated = build({
      translation: {
        locale: 'hi',
        fields: { name: 'पुणे:प्रतिष्ठान', description: '<p>मार्ग</p>' },
      },
    })
    expect(translated.languages).toEqual(['en', 'hi'])
    expect(translated.address.venueNameTranslations).toEqual([
      { language: 'en', value: 'Pratishthan (Main Center)' },
      { language: 'hi', value: 'प्रतिष्ठान' },
    ])
    expect(translated.descriptionTranslations.map(({ language }: any) => language)).toEqual([
      'en',
      'hi',
    ])
  })

  it('lists English alone where neither names a language', () => {
    const result = centreEventData({
      centre: centre(),
      state: { name: 'Nagaland', language: null },
      location,
      timezone: 'Asia/Kolkata',
      today,
    })
    expect(result.ok && result.data.languages).toEqual(['en'])
  })

  it('names the source, the pin and a public contact', () => {
    const data = build()
    expect(data).toMatchObject({
      syncSource: 'sycenters',
      syncId: '485',
      allowContact: true,
      contactPhone: '9511688330',
      contactEmail: null,
      registrationMode: 'sahaj-atlas',
      website: 'https://www.pratishthanpune.in/',
    })
    expect(data.address).toMatchObject({
      mapboxId: 'manual-sycenters-485',
      street: 'Shri Mataji Nirmaladevi Museum, NDA Road, Pune',
      latitude: 18.48915,
      longitude: 73.77955,
    })
  })

  it('registers through the centre’s own page when it has one', () => {
    expect(build({ registration_url: 'https://example.org/join' })).toMatchObject({
      registrationMode: 'external',
      externalRegistrationUrl: 'https://example.org/join',
    })
  })
})

describe('meetsAsCentre', () => {
  const stored = {
    weekdays: ['SA'],
    firstDate: '2026-12-26T13:00:00.000Z',
    firstDate_tz: 'Asia/Kolkata',
  }

  it('matches the same day at the same local time', () => {
    expect(meetsAsCentre(stored, centre())).toBe(true)
  })

  it('differs on a new day or time', () => {
    expect(meetsAsCentre(stored, centre({ time_day: 'SUNDAY' }))).toBe(false)
    expect(meetsAsCentre(stored, centre({ time_hour: 1900 }))).toBe(false)
  })
})

describe('htmlToText', () => {
  it('keeps paragraphs and decodes entities', () => {
    // `plainTextToLexical` drops the blank line between paragraphs.
    expect(htmlToText('<p><b>A</b> &amp; B</p><p>C&nbsp;&#2346;<br>D</p>').split('\n')).toEqual([
      'A & B',
      '',
      'C प',
      'D',
    ])
  })

  it('keeps a heading, a bullet and the words of a link, but not its address', () => {
    expect(htmlToText('<h2>When</h2><ul><li>Sun 6pm</li></ul>')).toBe('When\n\n• Sun 6pm')
    expect(htmlToText('see <a href="https://a.test/b">our page</a>')).toBe('see our page')
  })

  it('stands in for a reference to no character, and drops a control character', () => {
    expect(htmlToText('a&#1114112;b&#x110000;c&#0;d&amp;lt;')).toBe('a\ufffdb\ufffdc\ufffdd&lt;')
    // ⚠ A control character fails the write, and the run with it.
    expect(htmlToText('<p>Hall\u0001 3</p>')).toBe('Hall  3')
  })
})

describe('httpUrl', () => {
  it('adds a scheme, and drops anything that is not a web address', () => {
    expect(httpUrl('example.org')).toBe('https://example.org/')
    expect(httpUrl('http://example.org/a')).toBe('http://example.org/a')
    expect(httpUrl('mailto:a@b.c')).toBeNull()
    expect(httpUrl(' ')).toBeNull()
  })
})
