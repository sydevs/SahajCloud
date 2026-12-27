import { describe, expect, it } from 'vitest'

import { installBanners, SITUATIONS } from '@/components/admin/InstallGuide/model/banners'
import { buildInstallModel } from '@/components/admin/InstallGuide/model/installModel'
import { buildMilestones } from '@/components/admin/InstallGuide/model/milestones'
import { appSteps } from '@/components/admin/InstallGuide/steps/appSteps'
import { mapSite } from '@/lib/clients/mapSite'
import { APP_QUIET_DAYS, type AppTrackId, isQuiet, SITE_TRACKS, TRACKS } from '@/lib/clients/site'

const NOW = new Date()
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString()

/** An app's install, from what its map last reported about the atlas's own page. */
const read = (report: null | { channel?: boolean; lastSeen: string }) => {
  const model = buildInstallModel({
    type: 'app',
    site: mapSite({ type: 'app', site: { track: 'swift' } }),
    systemMeta: {
      embedMetadata: report
        ? {
            [new URL('/', process.env.SAHAJATLAS_URL).href]: {
              mode: 'inline',
              topLevel: true,
              urlWritable: true,
              paramPersisted: true,
              routing: 'path',
              ...report,
            },
          }
        : undefined,
    },
    track: null,
  })
  const milestones = buildMilestones({
    type: 'app',
    model,
    owned: false,
    track: null,
    region: { name: null, fallback: false, heldBy: null },
  })
  return {
    attention: !SITUATIONS[model.situation].healthy,
    banner: installBanners(model)[0]?.type,
    states: milestones.map((milestone) => milestone.state),
  }
}

describe('an app’s install', () => {
  it('waits for the first time the map is opened', () => {
    expect(read(null)).toEqual({ attention: true, banner: 'default', states: ['todo', 'todo'] })
  })

  it('is live once opened with the channel connected', () => {
    expect(read({ lastSeen: daysAgo(1), channel: true })).toEqual({
      attention: false,
      banner: 'success',
      states: ['done', 'done'],
    })
  })

  it('keeps Share to do while the channel was never seen', () => {
    expect(read({ lastSeen: daysAgo(1) })).toEqual({
      attention: false,
      banner: 'default',
      states: ['done', 'todo'],
    })
  })

  it('asks about an app nobody opened for longer than the quiet period', () => {
    expect(read({ lastSeen: daysAgo(APP_QUIET_DAYS + 1), channel: true })).toEqual({
      attention: true,
      banner: 'warning',
      states: ['quiet', 'done'],
    })
  })

  it('turns quiet after the period, never on its last day', () => {
    expect(isQuiet(daysAgo(APP_QUIET_DAYS), NOW)).toBe(false)
    expect(isQuiet(daysAgo(APP_QUIET_DAYS + 1), NOW)).toBe(true)
  })
})

describe('appSteps', () => {
  const tracks = SITE_TRACKS.filter((id): id is AppTrackId => TRACKS[id].platform === 'app')
  const text = (track: AppTrackId) =>
    JSON.stringify(appSteps(track, { apiKey: 'key-1', widgetUrl: 'https://atlas.test/' }))

  it.each(tracks)('opens the map with no place in its address, on %s', (track) => {
    expect(text(track)).toContain('https://atlas.test/')
    expect(text(track)).toContain('?key=')
    expect(text(track)).not.toMatch(/undefined|bbox|center=/)
  })

  it.each(tracks)('gives the key as a setting, never inside the code, on %s', (track) => {
    const snippets = appSteps(track, { apiKey: 'key-1', widgetUrl: 'https://atlas.test/' })
      .flatMap((step) => step.actions)
      .flatMap((action) => (typeof action === 'string' ? [] : (action.snippet ?? [])))
    const holding = snippets.filter((snippet) => snippet.value.includes('key-1'))
    expect(holding.map((snippet) => snippet.label)).toEqual(['Your key'])
    expect(text(track)).toContain('SAHAJ_ATLAS_KEY')
  })

  it.each(tracks)('connects the channel and asks for location, on %s', (track) => {
    expect(text(track)).toContain('SahajAtlasHost')
    expect(text(track)).toMatch(/NSLocationWhenInUse|ACCESS_FINE_LOCATION/)
  })
})
