import { describe, expect, it } from 'vitest'

import type { OpenItemEvent, OpenItemRow } from '@/lib/atlasOverview/status'
import {
  actionPrompt,
  openItem,
  overviewProgress,
  rowTarget,
  sortOpenItems,
} from '@/lib/atlasOverview/status'

const NOW = new Date('2026-11-05T12:00:00.000Z')

const event = (overrides: Partial<OpenItemEvent> = {}): OpenItemRow => ({
  createdAt: '2026-10-01T00:00:00.000Z',
  draft: false,
  hasManager: true,
  id: 1,
  kind: 'event',
  qualityOpenCount: 0,
  title: 'Tuesday Evening Meditation',
  updatedAt: '2026-11-01T00:00:00.000Z',
  verificationStage: 'verified',
  ...overrides,
})

const keysOf = (row: OpenItemRow) => openItem(row, NOW).statuses.map((status) => status.key)
const only = (row: OpenItemRow) => openItem(row, NOW).statuses[0]!

describe('openItem', () => {
  describe('every status in the table', () => {
    it('places an urgent listing ahead of everything, including a proposal', () => {
      const item = openItem(
        event({
          proposal: { changedFields: ['Title'], id: 7, receivedAt: '2026-11-01T00:00:00.000Z' },
          verificationStage: 'urgent',
        }),
        NOW,
      )
      expect(item.placing).toMatchObject({
        filter: 'overdue',
        key: 'overdue',
        label: 'Overdue',
        pill: 'error',
        counts: true,
      })
      expect(item.statuses.map((status) => status.key)).toEqual(['overdue', 'change-proposed'])
      expect(item.placing.action).toEqual({
        label: 'Verify',
        target: { collection: 'events', id: 1 },
      })
    })

    /** ⚠ From the stage's own check: an urgent listing unpublishes when it next comes due. */
    it('dates the unpublish from the next check, not from today', () => {
      const status = only(
        event({ nextCheckAt: '2026-11-09T00:00:00.000Z', verificationStage: 'urgent' }),
      )
      expect(status.lines).toEqual(['Unpublishes 9 Nov 2026'])
    })

    /** Three stages, one thing to do; `sortOpenItems` pins `urgent` jumping the queue. */
    it('gives reminded and escalated the same status', () => {
      for (const stage of ['reminded', 'escalated'] as const) {
        expect(only(event({ verificationStage: stage })).key).toBe('overdue')
      }
    })

    it('names the changed fields on a change proposal', () => {
      const status = only(
        event({
          proposal: {
            changedFields: ['Address', 'Schedule'],
            id: 42,
            receivedAt: '2026-11-03T00:00:00.000Z',
          },
        }),
      )
      expect(status).toMatchObject({
        filter: 'review',
        key: 'change-proposed',
        label: 'Change proposed',
        pill: 'success',
        rank: 1,
        counts: true,
      })
      expect(status.lines).toEqual(['Address, Schedule', 'Received 3 Nov 2026'])
      expect(status.action).toEqual({
        label: 'Review',
        target: { collection: 'user-submissions', id: 42 },
      })
    })

    it('names three changed fields and counts the rest', () => {
      const status = only(
        event({
          proposal: {
            changedFields: ['Address', 'Schedule', 'Title', 'Description', 'Images'],
            id: 42,
            receivedAt: '2026-11-03T00:00:00.000Z',
          },
        }),
      )
      expect(status.lines).toEqual(['Address, Schedule, Title +2 more', 'Received 3 Nov 2026'])
    })

    it('reads a new class proposal as its own row', () => {
      const status = only({
        id: 55,
        kind: 'proposal',
        receivedAt: '2026-11-02T00:00:00.000Z',
        title: 'A proposed event',
      })
      expect(status).toMatchObject({
        filter: 'review',
        key: 'class-proposed',
        label: 'New event proposed',
        rank: 1,
      })
      expect(status.lines).toEqual(['Received 2 Nov 2026'])
    })

    /** In no filter: an admin's list is the only one that holds these. */
    it('reads a refused sign-up as its own unfiltered row', () => {
      const status = only({
        id: 61,
        kind: 'refusal',
        reason: 'repeatedly refused sender',
        receivedAt: '2026-11-04T00:00:00.000Z',
        title: 'Nadia Haddad',
      })
      expect(status).toMatchObject({
        filter: null,
        key: 'confirmed-spam-pending',
        label: 'Flagged as spam',
        counts: true,
      })
      expect(status.lines).toEqual(['Repeatedly refused sender', 'Received 4 Nov 2026'])
    })

    /** Also an admin's alone, and ranked with Overdue: nobody got their mail. */
    it('reads an undelivered row as its own unfiltered status', () => {
      const status = only({
        id: 62,
        intake: 'registration',
        kind: 'delivery-failed',
        receivedAt: '2026-11-04T00:00:00.000Z',
        title: 'Nadia Haddad',
      })
      expect(status).toMatchObject({
        filter: null,
        key: 'delivery-failed',
        label: 'Delivery failed',
        counts: true,
        rank: 2,
      })
      expect(status.lines).toEqual(['This registration was never delivered', 'Received 4 Nov 2026'])
      expect(status.action).toEqual({
        label: 'Send again',
        target: { collection: 'user-submissions', id: 62 },
      })
    })

    it('asks for a manager on an unadopted listing', () => {
      const status = only(event({ hasManager: false, verificationStage: 'unverified' }))
      expect(status).toMatchObject({
        filter: 'no-manager',
        key: 'no-manager',
        pill: 'warning',
      })
      expect(status.action).toEqual({
        label: 'Assign manager',
        target: { collection: 'events', id: 1 },
      })
      // When it was added says nothing the pill does not.
      expect(status.lines).toEqual([])
    })

    it('does not ask for a manager on a denied listing', () => {
      expect(keysOf(event({ hasManager: false, verificationStage: 'denied' }))).toEqual([
        'up-to-date',
      ])
    })

    it('counts recommendations against nothing', () => {
      const status = only(event({ qualityOpenCount: 2 }))
      expect(status).toMatchObject({
        counts: false,
        filter: 'recommendations',
        key: 'recommendations',
        label: '2 recommendations',
        pill: 'always-white',
        rank: 4,
      })
      expect(status.action?.label).toBe('Improve listing')
    })

    it("uses the failed checks' own labels where the reader paid for them", () => {
      expect(only(event({ qualityOpenCount: 1 })).lines).toEqual([
        '1 thing would make this listing easier to find',
      ])
      expect(
        only(event({ qualityOpenCount: 2, recommendations: ['Add photos', 'Add a description'] }))
          .lines,
      ).toEqual(['Add photos, Add a description'])
    })

    it('offers a draft the edit it was left in the middle of', () => {
      const status = only(event({ draft: true }))
      expect(status).toMatchObject({ filter: 'review', key: 'draft', pill: 'light-gray', rank: 5 })
      expect(status.lines).toEqual(['Last edited 1 Nov 2026'])
      expect(status.action?.label).toBe('Continue editing')
    })

    it('offers unpublished edits as optionally as a recommendation', () => {
      const status = only(event({ unpublishedEditsAt: '2026-11-02T00:00:00.000Z' }))
      expect(status).toMatchObject({
        counts: false,
        filter: 'recommendations',
        key: 'unpublished-edits',
        label: 'Unpublished edits',
      })
      expect(status.lines).toEqual(['Last edited 2 Nov 2026'])
      expect(status.action?.label).toBe('Continue editing')
    })

    it('says when an expired listing will be deleted', () => {
      const status = only(
        event({ nextCheckAt: '2026-11-19T00:00:00.000Z', verificationStage: 'expired' }),
      )
      expect(status).toMatchObject({ filter: 'overdue', key: 'expired', rank: 6 })
      expect(status.lines).toEqual(['Deleted on 19 Nov 2026'])
    })

    it('draws the tick, not a pill, for a listing with nothing open', () => {
      const status = only(event({ nextCheckAt: '2026-12-01T00:00:00.000Z' }))
      expect(status).toMatchObject({ counts: false, key: 'up-to-date', pill: 'check', rank: 7 })
      expect(status.lines).toEqual(['Next check 1 Dec 2026'])
      expect(status.action).toBeNull()
    })

    it('leaves a finished listing with nothing to do', () => {
      const status = only(
        event({ scheduleEnd: '2026-09-30T00:00:00.000Z', verificationStage: 'finished' }),
      )
      expect(status).toMatchObject({ counts: false, key: 'finished', rank: 8 })
      expect(status.lines).toEqual(['Ended 30 Sept 2026'])
      expect(status.action).toBeNull()
    })
  })

  describe('the next step as a sentence', () => {
    it('says what the step is for, its opening words the link', () => {
      expect(actionPrompt(only(event({ verificationStage: 'urgent' })))).toEqual({
        after: ' to keep it on the map.',
        link: 'Verify this event',
      })
    })

    it('asks an admin for a region manager rather than a verification', () => {
      const status = only(event({ unmanagedRegionId: 9, verificationStage: 'urgent' }))
      expect(actionPrompt(status)?.link).toBe('Add a region manager')
    })

    it('has none for a status with no next step', () => {
      expect(actionPrompt(only(event({ verificationStage: 'finished' })))).toBeNull()
    })
  })

  describe("an admin's row", () => {
    const unmanaged = event({ unmanagedRegionId: 9, verificationStage: 'urgent' })

    it('says no region manager, and offers to add one', () => {
      const status = only(unmanaged)
      expect(status.lines).toContain('No region manager')
      expect(status.action).toEqual({
        label: 'Add region manager',
        target: { collection: 'regions', id: 9 },
      })
    })

    it("leaves everyone else's row verifying the event", () => {
      expect(only(event({ verificationStage: 'urgent' })).action?.target.collection).toBe('events')
    })
  })

  /** ⚠ A row shows every status it has, and the lowest rank places it. */
  describe('a row with several statuses', () => {
    const busy = event({ draft: true, qualityOpenCount: 3, verificationStage: 'urgent' })

    it('shows all of them and is placed by the lowest rank', () => {
      const item = openItem(busy, NOW)
      expect(item.statuses.map((status) => status.key)).toEqual([
        'overdue',
        'recommendations',
        'draft',
      ])
      expect(item.placing.key).toBe('overdue')
    })

    it('belongs to every filter its statuses name, once each', () => {
      expect(openItem(busy, NOW).filters.sort()).toEqual(['overdue', 'recommendations', 'review'])
    })

    it('counts once, however many of its statuses count', () => {
      expect(openItem(busy, NOW).counts).toBe(true)
      expect(openItem(event({ qualityOpenCount: 3 }), NOW).counts).toBe(false)
    })
  })

  describe('sortOpenItems', () => {
    it('orders by rank, then the soonest deadline, then the longest wait', () => {
      const rows: OpenItemRow[] = [
        event({ id: 1, verificationStage: 'reminded' }),
        event({ id: 2, verificationStage: 'urgent' }),
        event({ createdAt: '2026-09-01T00:00:00.000Z', id: 3, verificationStage: 'escalated' }),
        event({ hasManager: false, id: 4, verificationStage: 'unverified' }),
      ]
      const ordered = sortOpenItems(rows.map((row) => openItem(row, NOW)))
      expect(ordered.map((item) => item.row.id)).toEqual([2, 3, 1, 4])
    })

    it('sorts a row with no deadline after the ones that have one', () => {
      const withDeadline = openItem(
        event({ id: 1, nextCheckAt: '2026-11-19T00:00:00.000Z', verificationStage: 'expired' }),
        NOW,
      )
      const without = openItem(event({ id: 2, verificationStage: 'expired' }), NOW)
      expect(sortOpenItems([without, withDeadline]).map((item) => item.row.id)).toEqual([1, 2])
    })
  })

  describe('a service with a problem on its site (#1055)', () => {
    const PAGE = 'https://yogaessonne.fr/carte'
    /** Under the widget's 280×360 floors, which the lines and the prompt quote (#1264). */
    const BOX = { width: 220, height: 640, page: PAGE }
    const service = (
      overrides: Partial<Extract<OpenItemRow, { kind: 'service'; notInstalled: null }>> = {},
    ): OpenItemRow => ({
      checkedAt: '2026-11-04T07:00:00.000Z',
      id: 43,
      kind: 'service',
      missingOn: null,
      notInstalled: null,
      owned: false,
      releasedAt: null,
      searchProblem: true,
      title: 'Yoga Essonne',
      tooSmall: null,
      ...overrides,
    })
    const review = { label: 'Review', target: { collection: 'clients', id: 43, view: 'install' } }

    const promptOf = (row: OpenItemRow) => actionPrompt(openItem(row, NOW).placing)
    const lead = {
      href: PAGE,
      link: 'your site',
      text: 'Check ',
    }
    const missing = { before: ', then ', lead, link: 'review the install' }

    it('dates a search problem, and sends the reader to the Install tab', () => {
      const item = openItem(service(), NOW)
      expect(item.placing).toMatchObject({
        action: review,
        key: 'search-problem',
        label: 'Search problem',
        lines: ['Checked 4 Nov 2026'],
        pill: 'warning',
      })
      expect(item.since).toBe('2026-11-04T07:00:00.000Z')
      expect(rowTarget(item.row)).toEqual({ collection: 'clients', id: 43, view: 'install' })
    })

    it('says what fixing a search problem buys', () => {
      expect(promptOf(service())).toEqual({
        after: ' so that Google can read your map.',
        link: 'Review the install',
      })
    })

    it('reports an embed too small to browse in, with the box and the floors (#1322)', () => {
      const item = openItem(service({ searchProblem: false, tooSmall: BOX }), NOW)
      expect(item.statuses.map((s) => s.key)).toEqual(['embed-too-small'])
      expect(item.placing).toMatchObject({
        action: review,
        label: 'Map too small',
        lines: ['220×640 pixels — needs at least 280×360', 'Checked 4 Nov 2026'],
        pill: 'warning',
        rank: 3,
      })
      expect(item.counts).toBe(true)
      expect(item.filters).toEqual([])
    })

    it('says the size in the sentence alone, and links the page it was measured on', () => {
      const { placing } = openItem(service({ searchProblem: false, tooSmall: BOX }), NOW)
      expect(actionPrompt(placing)).toEqual({
        after: '.',
        before: 'The map is 220×640 pixels on your page. It needs at least 280×360 pixels. Check ',
        href: PAGE,
        link: 'your site',
      })
      expect(placing.promptLines).toEqual(['Checked 4 Nov 2026'])
    })

    it('shows both when the box and a search check are wrong, the box first', () => {
      const item = openItem(service({ tooSmall: BOX }), NOW)
      expect(item.statuses.map((s) => s.key)).toEqual(['embed-too-small', 'search-problem'])
      expect(item.placing.key).toBe('embed-too-small')
    })

    it('says nothing about the box on an embed that fits', () => {
      expect(openItem(service(), NOW).statuses.map((s) => s.key)).toEqual(['search-problem'])
    })

    // The loader emits no such row. `placing` is read unguarded, so the fold
    // owes an answer rather than an empty list.
    it('answers up to date for a row carrying no problem at all', () => {
      const item = openItem(service({ searchProblem: false }), NOW)
      expect(item.placing.key).toBe('up-to-date')
      expect(item.counts).toBe(false)
    })

    it('reports only the missing map once the misses released the region', () => {
      const item = openItem(
        service({ missingOn: PAGE, releasedAt: '2026-11-03T03:00:00.000Z', tooSmall: BOX }),
        NOW,
      )
      expect(item.statuses.map((s) => s.key)).toEqual(['map-not-found'])
    })

    it('reports a missing map instead, ranked with Overdue', () => {
      const item = openItem(service({ missingOn: PAGE }), NOW)
      expect(item.statuses.map((s) => s.key)).toEqual(['map-not-found'])
      expect(item.placing).toMatchObject({
        action: review,
        label: 'Map not found',
        lines: ['Checked 4 Nov 2026'],
        pill: 'error',
        rank: 2,
      })
      expect(promptOf(service({ missingOn: PAGE }))).toEqual({
        ...missing,
        after: '.',
      })
    })

    it('tells an owner what the map is keeping, with no count of the misses', () => {
      expect(promptOf(service({ missingOn: PAGE, owned: true }))).toEqual({
        ...missing,
        after: ' so that we can keep sending people from Google to your website.',
      })
    })

    it('says what has been lost once the region is released', () => {
      expect(
        promptOf(service({ missingOn: PAGE, releasedAt: '2026-11-03T03:00:00.000Z' })),
      ).toEqual({
        ...missing,
        after:
          '. Until the map is back, we cannot send people from Google to your website. Contact us if you need help.',
      })
    })

    it('asks whether an app nobody opened for a long while still works', () => {
      const item = openItem(
        {
          id: 47,
          kind: 'service',
          notInstalled: null,
          quietSince: '2026-08-04T07:00:00.000Z',
          title: 'Atlas App',
        },
        NOW,
      )
      expect(item.statuses.map((s) => s.key)).toEqual(['app-quiet'])
      expect(item.placing.lines).toEqual(['Last opened 4 Aug 2026'])
      expect(item.since).toBe('2026-08-04T07:00:00.000Z')
    })

    const notInstalled = (state: 'not-detected' | 'unconfirmed'): OpenItemRow => ({
      addedAt: '2026-11-04T07:00:00.000Z',
      id: 43,
      kind: 'service',
      notInstalled: state,
      title: 'Yoga Essonne',
    })
    const followUp = { after: ' and follow up with its managers.', link: 'Review the install' }

    it('lists a service that never installed, dated from when it was added', () => {
      const item = openItem(notInstalled('not-detected'), NOW)
      expect(item.statuses.map((s) => s.key)).toEqual(['not-installed'])
      expect(item.placing).toMatchObject({
        action: review,
        label: 'Not installed',
        lines: ['Atlas not detected yet', 'Added 4 Nov 2026'],
        pill: 'light-gray',
        rank: 4,
      })
      expect(item.since).toBe('2026-11-04T07:00:00.000Z')
      expect(actionPrompt(item.placing)).toEqual(followUp)
    })

    it('tells a detected but unconfirmed install apart from one not started', () => {
      const item = openItem(notInstalled('unconfirmed'), NOW)
      expect(item.placing.lines[0]).toBe('Atlas detected, not yet confirmed')
      expect(actionPrompt(item.placing)).toEqual(followUp)
    })
  })

  describe('overviewProgress', () => {
    it('reads as a share on track, with the count still to go', () => {
      expect(overviewProgress(2, 8)).toEqual({
        label: '75% on track · 2 to go',
        open: 2,
        percent: 75,
        total: 8,
      })
    })

    it('calls an empty scope fully on track rather than dividing by zero', () => {
      expect(overviewProgress(0, 0)).toMatchObject({ percent: 100 })
    })
  })
})
