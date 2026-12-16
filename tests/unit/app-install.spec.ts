import { describe, expect, it } from 'vitest'

import { appInstall } from '@/components/admin/InstallGuide/appModel'
import { APP_TRACKS, appSteps, type AppTrack } from '@/components/admin/InstallGuide/appSteps'
import { APP_QUIET_DAYS, appQuietSince } from '@/lib/clients/appReport'

const NOW = new Date('2026-12-16T00:00:00.000Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString()

const read = (report: Parameters<typeof appInstall>[0]) => {
  const { attention, banners, milestones } = appInstall(report, NOW)
  return {
    attention,
    banner: banners[0]?.type,
    states: milestones.map((milestone) => milestone.state),
  }
}

describe('appInstall', () => {
  it('waits for the first time the map is opened', () => {
    expect(read(null)).toEqual({ attention: true, banner: 'default', states: ['todo', 'todo'] })
  })

  it('is live once opened with the channel connected', () => {
    const seen = daysAgo(1)
    expect(read({ lastSeen: seen, channelSeen: seen })).toEqual({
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
    const seen = daysAgo(APP_QUIET_DAYS + 1)
    expect(read({ lastSeen: seen, channelSeen: seen })).toEqual({
      attention: true,
      banner: 'warning',
      states: ['quiet', 'done'],
    })
  })
})

describe('appQuietSince', () => {
  it('starts after the quiet period, never on its last day', () => {
    expect(appQuietSince({ lastSeen: daysAgo(APP_QUIET_DAYS) }, NOW)).toBeNull()
    const quiet = daysAgo(APP_QUIET_DAYS + 1)
    expect(appQuietSince({ lastSeen: quiet }, NOW)).toBe(quiet)
  })

  it('says nothing about an app never opened, which is an install still to do', () => {
    expect(appQuietSince(null, NOW)).toBeNull()
  })
})

describe('appSteps', () => {
  const tracks = Object.keys(APP_TRACKS) as AppTrack[]
  const text = (track: AppTrack) =>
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
