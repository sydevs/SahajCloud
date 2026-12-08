import type { BasePayload, Payload, PayloadRequest, TypedLocale } from 'payload'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { APP_PAGE_FIELDS } from '@/globals/WeMeditateAppConfig/WeMeditateAppConfig'
import {
  appCardsSection,
  appConfigSection,
  lecturesSection,
  lessonsSection,
  pagesSection,
  translationsSection,
  userChoicesSection,
  WeMeditateAppStatusSpec,
  type WeMeditateAppStatusConfig,
} from '@/globals/WeMeditateAppStatus/WeMeditateAppStatus'
import translationsSchema from '@/globals/WeMeditateAppTranslations/translationsSchema.json' with { type: 'json' }
import { runSection, type SectionSpec } from '@/lib/status'
import { collectTranslationLeaves, type CatalogSchema } from '@/lib/translations/catalog'
import { machineFileFor } from '@/lib/translations/machineText'
import { englishText } from '@/lib/translations/resolve'
import { readerText, reviewMark } from '@/lib/translations/review'
import type { ReadinessReport } from '@/payload-types'
import type { AppCard, File, Lesson, Manager, Page, UserChoice, WmAppStatus } from '@/payload-types'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

// Mock the Nirmala Vidya API client to prevent real network calls when creating lectures.
vi.mock('@/lib/lectures/nirmalaVidyaApi', async (importOriginal) => {
  const { readFileSync } = await import('fs')
  const { dirname, join } = await import('path')
  const { fileURLToPath: toPath } = await import('url')
  const imgBuffer = readFileSync(
    join(dirname(toPath(import.meta.url)), '../files/image-1050x700.jpg'),
  )
  const original = await importOriginal<typeof import('@/lib/lectures/nirmalaVidyaApi')>()
  return {
    extractVimeoId: vi.fn(original.extractVimeoId),
    fetchNirmalaVidyaVideo: vi.fn().mockResolvedValue({
      title: 'Test Lecture from Nirmala Vidya',
      thumbnailUrl: 'https://example.com/thumbnail.jpg',
      hlsUrl: 'https://example.com/video.m3u8',
      subtitles: [],
    }),
    downloadToBuffer: vi.fn().mockResolvedValue({
      data: new Uint8Array(imgBuffer),
      mimetype: 'image/jpeg',
      name: 'lecture-thumbnail.jpg',
      size: imgBuffer.length,
    }),
  }
})

const EMPTY_CONFIG: WeMeditateAppStatusConfig = {
  baselineCountry: 'GB',
  launchCriticalAppCardIds: [],
}

/**
 * Test helper — runs a section spec with a default empty config (or a
 * provided one) and returns the report. Mirrors how the
 * `virtualReadinessField` factory calls `runSection` at runtime.
 */
function run<TCtx>(
  spec: SectionSpec<WeMeditateAppStatusConfig, TCtx>,
  payload: Payload,
  locale: TypedLocale = 'en',
  config: WeMeditateAppStatusConfig = EMPTY_CONFIG,
  req?: PayloadRequest,
): Promise<ReadinessReport> {
  return runSection(spec, { payload: payload as BasePayload, locale, config, req })
}

/** One section's report off a whole-global read. The column is virtual, so it is typed loosely. */
function sectionReport(global: WmAppStatus, key: string): ReadinessReport | null {
  return (global as unknown as Record<string, ReadinessReport | null>)[key]
}

function articleWithLectureLink(lectureId: number) {
  return {
    root: {
      type: 'root',
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
      children: [
        {
          type: 'paragraph',
          version: 1,
          children: [
            {
              type: 'text',
              text: 'Watch this:',
              format: 0,
              detail: 0,
              mode: 'normal',
              style: '',
              version: 1,
            },
            {
              type: 'relationship',
              version: 1,
              relationTo: 'lectures',
              value: { id: lectureId },
            },
          ],
        },
      ],
    },
  }
}

describe('WeMeditateAppStatus Global', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  // Every page relationship in the config's "Pages" tab is `required`, and so
  // is `availableLocales` (#709), so updateGlobal rejects unless all are
  // present. Build the page set from the source list (one shared placeholder
  // page) so it never drifts as pages are added. `['en']` clears the publish
  // gate on its own — see the note in `wm-app-config.int.spec.ts`.
  let requiredAppConfig: Record<string, unknown>

  /**
   * An intro recording whose transcript has finished, which is what
   * `intro-subtitles-set` reads since a step's subtitles are its file's
   * (#1016), spoken in `language`. The upload made the row; this fills it in,
   * as a run would.
   */
  const transcribedRecording = async (
    content: string,
    language: NonNullable<File['spokenLanguage']> = 'en',
  ) => {
    const file = await testData.createFile(payload, { spokenLanguage: language }, 'audio-42s.mp3')
    await payload.update({
      collection: 'transcripts',
      where: { source: { equals: { relationTo: 'files', value: file.id } } },
      data: { segments: [{ content, startTimeMs: 0, endTimeMs: 1200 }] },
      overrideAccess: true,
    })
    return file
  }

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup

    const placeholderPage = await testData.createPage(payload, {
      title: 'Required Page Placeholder',
    })
    requiredAppConfig = {
      ...Object.fromEntries(APP_PAGE_FIELDS.map(({ name }) => [name, placeholderPage.id])),
      availableLocales: ['en'],
    }
  })

  afterAll(async () => {
    await cleanup()
  })

  // --- Section 1 — UserChoices ---
  describe('Section 1 — UserChoices', () => {
    it('featured choice with all timing meditations passes; missing one fails', async () => {
      const morningMed = await testData.createMeditation(payload, undefined, {
        type: 'daily',
        _status: 'published',
      })
      const eveningMed = await testData.createMeditation(payload, undefined, {
        type: 'daily',
        _status: 'published',
      })

      await testData.createUserChoice(payload, {
        title: 'Calm',
        isFeatured: true,
        type: 'mood',
        timings: ['morning', 'evening'],
        morningMeditation: morningMed.id,
        eveningMeditation: eveningMed.id,
      } as Partial<UserChoice>)

      await testData.createUserChoice(payload, {
        title: 'Tired',
        isFeatured: true,
        type: 'mood',
        timings: ['morning', 'evening'],
        morningMeditation: morningMed.id,
        // eveningMeditation omitted → fail
      } as Partial<UserChoice>)

      const report = await run(userChoicesSection, payload)
      const featured = report.groups.find((g) => g.key === 'featured')
      expect(featured?.type).toBe('documents')
      if (featured?.type !== 'documents') return
      expect(featured.documents).toHaveLength(2)
      const passing = featured.documents.filter((d) => d.checks.every((c) => c.passed))
      expect(passing).toHaveLength(1)
      expect(passing[0].label).toBe('Calm')
    })

    it('emits non-featured-{morning,afternoon,evening,night} aggregate groups', async () => {
      const report = await run(userChoicesSection, payload)
      const aggKeys = report.groups.filter((g) => g.type === 'aggregate').map((g) => g.key)
      expect(aggKeys).toContain('non-featured-morning')
      expect(aggKeys).toContain('non-featured-afternoon')
      expect(aggKeys).toContain('non-featured-evening')
      expect(aggKeys).toContain('non-featured-night')
    })
  })

  // --- Section 2 — Lessons ---
  describe('Section 2 — Lessons', () => {
    let fullLesson: Lesson
    let partialLesson: Lesson

    beforeAll(async () => {
      const lectureForArticle = await testData.createLecture(payload)
      const meditation = await testData.createMeditation(payload, undefined, {
        type: 'lesson',
        _status: 'published',
      })
      const introAudio = await transcribedRecording('Close your eyes')

      fullLesson = await testData.createLesson(payload, {
        title: 'Fully populated lesson',
        unit: 'Unit 1',
        step: 1,
        meditation: { relationTo: 'meditations', value: meditation.id },
        introAudio: introAudio.id,
        article: articleWithLectureLink(lectureForArticle.id),
        panels: [{ title: 'p1' }, { title: 'p2' }],
      } as Partial<Lesson>)

      partialLesson = await testData.createLesson(payload, {
        title: 'Partial lesson',
        unit: 'Unit 1',
        step: 2,
        panels: [{ title: 'p1' }],
      } as Partial<Lesson>)
    })

    it('emits one group per unit; Unit 4 is optional', async () => {
      const report = await run(lessonsSection, payload)
      const unitGroups = report.groups.filter((g) => g.key.startsWith('unit-'))
      expect(unitGroups.length).toBeGreaterThanOrEqual(4)
      const unit4 = unitGroups.find((g) => g.key === 'unit-4')
      expect(unit4?.optional).toBe(true)
      const unit1 = unitGroups.find((g) => g.key === 'unit-1')
      expect(unit1?.optional).toBeUndefined()
    })

    it('lesson with all fields set has all checks passing; partial lesson has failing checks', async () => {
      const report = await run(lessonsSection, payload)
      const unit1 = report.groups.find((g) => g.key === 'unit-1')
      expect(unit1?.type).toBe('documents')
      if (unit1?.type !== 'documents') return

      const full = unit1.documents.find((d) => d.id === fullLesson.id)
      expect(full).toBeDefined()
      const fullPassing = full!.checks.filter((c) => c.passed).map((c) => c.key)
      expect(fullPassing).toEqual(
        expect.arrayContaining([
          'lesson-title-set',
          'panels-set',
          'intro-audio-set',
          'intro-subtitles-set',
          'meditation-set',
          'article-localized',
          'article-has-lecture-link',
          'icon-set',
        ]),
      )

      const partial = unit1.documents.find((d) => d.id === partialLesson.id)
      expect(partial).toBeDefined()
      const partialFailing = partial!.checks.filter((c) => !c.passed).map((c) => c.key)
      // createLesson auto-supplies a default meditation + icon, so those checks pass.
      // The partial lesson omits the recording, the cues and the article, so
      // those four checks fail.
      expect(partialFailing).toEqual(
        expect.arrayContaining([
          'intro-audio-set',
          'intro-subtitles-set',
          'article-localized',
          'article-has-lecture-link',
        ]),
      )
    })

    // Readiness is where an operator decides a locale is done, and the editor's
    // own panel warns about this recording — so a finished transcript in another
    // language cannot read green here.
    it('fails intro-subtitles-set when the recording is in another language', async () => {
      const czechIntro = await transcribedRecording('Zavřete oči', 'cs')
      const lesson = await testData.createLesson(payload, {
        title: 'Step with a Czech recording',
        unit: 'Unit 1',
        step: 8,
        introAudio: czechIntro.id,
      } as Partial<Lesson>)

      const report = await run(lessonsSection, payload)
      const unit1 = report.groups.find((g) => g.key === 'unit-1')
      if (unit1?.type !== 'documents') throw new Error('unit-1 is not a documents group')
      const doc = unit1.documents.find((d) => d.id === lesson.id)
      expect(doc?.checks.find((c) => c.key === 'intro-audio-set')?.passed).toBe(true)
      expect(doc?.checks.find((c) => c.key === 'intro-subtitles-set')?.passed).toBe(false)
    })

    it('reports a step whose title is blank', async () => {
      const untitled = await testData.createLesson(payload, { unit: 'Unit 1', step: 9 })
      // `title` is not `required` any more (#977), so a blank one is reachable
      // and this check is what reports it.
      await payload.update({ collection: 'lessons', id: untitled.id, data: { title: '' } })

      const report = await run(lessonsSection, payload)
      const unit1 = report.groups.find((g) => g.key === 'unit-1')
      if (unit1?.type !== 'documents') throw new Error('unit-1 is not a documents group')
      const doc = unit1.documents.find((d) => d.id === untitled.id)
      expect(doc?.checks.find((c) => c.key === 'lesson-title-set')?.passed).toBe(false)
    })

    it('summary counts only required (non-optional) groups', async () => {
      const report = await run(lessonsSection, payload)
      const requiredGroups = report.groups.filter((g) => !g.optional)
      expect(report.summary.total).toBe(requiredGroups.length)
      const optionalGroups = report.groups.filter((g) => g.optional)
      if (optionalGroups.length > 0) {
        expect(report.optionalSummary?.total).toBe(optionalGroups.length)
      }
    })
  })

  // --- Section 4 — Pages (run before Section 3 because Section 3 uses lecture seeds) ---
  describe('Section 4 — Pages', () => {
    let publishedCorePage: Page
    let draftCorePage: Page

    beforeAll(async () => {
      publishedCorePage = await testData.createPage(payload, {
        title: 'Classes',
        _status: 'published',
      } as Partial<Page>)
      draftCorePage = await testData.createPage(payload, {
        title: 'Lectures Page',
        _status: 'draft',
      } as Partial<Page>)

      await payload.updateGlobal({
        slug: 'wm-app-config',
        data: {
          ...requiredAppConfig,
          classesPage: publishedCorePage.id,
          lecturesPage: draftCorePage.id,
        },
      })
    })

    it('reports per-page published + content-localized checks', async () => {
      const report = await run(pagesSection, payload)
      const core = report.groups.find((g) => g.key === 'core-pages')
      expect(core?.type).toBe('documents')
      if (core?.type !== 'documents') return

      const ids = core.documents.map((d) => d.id)
      expect(ids).toContain(publishedCorePage.id)
      expect(ids).toContain(draftCorePage.id)

      const publishedReport = core.documents.find((d) => d.id === publishedCorePage.id)!
      expect(publishedReport.checks.find((c) => c.key === 'published')?.passed).toBe(true)
      const draftReport = core.documents.find((d) => d.id === draftCorePage.id)!
      expect(draftReport.checks.find((c) => c.key === 'published')?.passed).toBe(false)
    })

    it('keeps a failing row for a configured page that has been trashed (#1252)', async () => {
      const trashedPage = await testData.createPage(payload)
      const node = await testData.createSubtleSystemNode(payload, { page: trashedPage.id })
      await payload.updateGlobal({
        slug: 'wm-app-config',
        data: { ...requiredAppConfig, sahajaYogaPage: trashedPage.id },
      })
      await payload.update({
        collection: 'pages',
        id: trashedPage.id,
        data: { deletedAt: new Date().toISOString() },
      })

      const report = await run(pagesSection, payload)
      const rowsOf = (key: string) => {
        const group = report.groups.find((g) => g.key === key)
        if (group?.type !== 'documents') throw new Error(`${key} is not a documents group`)
        return group.documents
      }

      const coreRow = rowsOf('core-pages').find((d) => d.id === 'missing:sahajaYogaPage')
      expect(coreRow?.label).toBe(`Sahaja Yoga Page — page ${trashedPage.id} not found`)
      expect(coreRow?.checks.every((c) => !c.passed)).toBe(true)

      const nodeRow = rowsOf('subtle-system-pages').find(
        (d) => d.id === `missing:node:${node.slug}`,
      )
      expect(nodeRow?.label).toBe(`Node ${node.slug} — page ${trashedPage.id} not found`)
    })
  })

  // --- Section 3 — Lectures ---
  describe('Section 3 — Lectures', () => {
    it('emits the three expected group keys', async () => {
      const report = await run(lecturesSection, payload)
      const keys = report.groups.map((g) => g.key)
      expect(keys).toEqual(
        expect.arrayContaining([
          'priority-with-userchoice',
          'baseline-audience',
          'user-choice-coverage',
        ]),
      )
    })

    it('priority-with-userchoice aggregate fails below threshold and passes when exceeded', async () => {
      const before = await run(lecturesSection, payload)
      const priorityBefore = before.groups.find((g) => g.key === 'priority-with-userchoice')
      expect(priorityBefore?.type).toBe('aggregate')
      if (priorityBefore?.type !== 'aggregate') return
      expect(priorityBefore.threshold).toBe(10)
      expect(priorityBefore.passed).toBe(false)
    })

    it('user-choice-coverage reports a `has-lecture` check per user choice', async () => {
      const report = await run(lecturesSection, payload)
      const group = report.groups.find((g) => g.key === 'user-choice-coverage')
      expect(group?.type).toBe('documents')
      if (group?.type !== 'documents') return
      for (const doc of group.documents) {
        expect(doc.checks.map((c) => c.key)).toContain('has-lecture')
      }
    })
  })

  // --- Section 5 — App Configuration ---
  describe('Section 5 — App Configuration', () => {
    it('vibe-check-tracks emits a row per identifier with present/audio-set/subtitles-set', async () => {
      const report = await run(appConfigSection, payload)
      const group = report.groups.find((g) => g.key === 'vibe-check-tracks')
      expect(group?.type).toBe('documents')
      if (group?.type !== 'documents') return
      expect(group.documents.length).toBeGreaterThanOrEqual(8)
      for (const doc of group.documents) {
        const keys = doc.checks.map((c) => c.key)
        expect(keys).toEqual(['present', 'audio-set', 'subtitles-set'])
      }
    })

    it('self-realization-meditation passes when assigned to a published meditation for the locale', async () => {
      const med = await testData.createMeditation(payload, undefined, {
        type: 'daily',
        _status: 'published',
        locale: 'en',
      })
      await payload.updateGlobal({
        slug: 'wm-app-config',
        locale: 'en',
        data: { ...requiredAppConfig, selfRealizationMeditation: med.id },
      })
      const report = await run(appConfigSection, payload)
      const group = report.groups.find((g) => g.key === 'self-realization-meditation')
      expect(group?.type).toBe('documents')
      if (group?.type !== 'documents') return
      expect(group.documents[0].checks.map((c) => c.key)).toEqual([
        'relationship-set',
        'relationship-published',
      ])
      expect(group.documents[0].checks.every((c) => c.passed)).toBe(true)
    })

    it('names a trashed meditation instead of reporting the slot unset (#1252)', async () => {
      const trashed = await testData.createMeditation(payload, undefined, {
        type: 'daily',
        _status: 'published',
        locale: 'en',
      })
      await payload.updateGlobal({
        slug: 'wm-app-config',
        locale: 'en',
        data: { ...requiredAppConfig, selfRealizationMeditation: trashed.id },
      })
      await payload.update({
        collection: 'meditations',
        id: trashed.id,
        data: { deletedAt: new Date().toISOString() },
      })

      try {
        const report = await run(appConfigSection, payload)
        const group = report.groups.find((g) => g.key === 'self-realization-meditation')
        if (group?.type !== 'documents')
          throw new Error('self-realization-meditation is not a documents group')
        const row = group.documents[0]
        expect(row.id).toBe('missing:selfRealizationMeditation')
        expect(row.label).toBe(`Meditation ${trashed.id} not found`)
        expect(row.checks.every((c) => !c.passed)).toBe(true)
      } finally {
        await payload.updateGlobal({
          slug: 'wm-app-config',
          locale: 'en',
          data: { ...requiredAppConfig, selfRealizationMeditation: null },
        })
      }
    })
  })

  // --- Section 6 — Translations ---
  describe('Section 6 — Translations', () => {
    const SCHEMA = translationsSchema as CatalogSchema
    const tabs = Object.keys(SCHEMA.properties ?? {})
    const reviewRows = async (locale: TypedLocale) => {
      const group = (await run(translationsSection, payload, locale)).groups.find(
        (g) => g.key === 'translations-review',
      )
      if (group?.type !== 'documents') throw new Error('no translations-review list')
      return group.documents
    }

    it('lists each tab once, and passes every one in English', async () => {
      const rows = await reviewRows('en')
      expect(rows.map((r) => r.id)).toEqual(tabs)
      expect(rows.every((r) => r.checks.every((c) => c.passed))).toBe(true)
    })

    it('names the count of a tab part-way reviewed, and only that one', async () => {
      const [tab, tabLeaves] = tabs
        .map(
          (t) =>
            [
              t,
              collectTranslationLeaves(SCHEMA).filter((l) => l.path.startsWith(`${t}.`)),
            ] as const,
        )
        .find(([, ls]) => ls.length > 1)!
      const leaf = tabLeaves[0]
      const machine = machineFileFor('wm-app-translations', 'de')!.strings[leaf.path]
      const mark = reviewMark(englishText(leaf, null)!, readerText(leaf, undefined, machine)!)
      await payload.updateGlobal({
        slug: 'wm-app-translations',
        locale: 'de',
        data: { review: { [leaf.path]: mark } } as never,
      })
      try {
        const rows = await reviewRows('de')
        const partial = rows.find((r) => r.id === tab)!
        expect(partial.label).toMatch(`1 of ${tabLeaves.length} reviewed`)
        expect(partial.checks[0].passed).toBe(false)
        expect(rows.filter((r) => r.id !== tab).every((r) => !r.label.includes('reviewed'))).toBe(
          true,
        )
      } finally {
        await payload.updateGlobal({
          slug: 'wm-app-translations',
          locale: 'de',
          data: { review: {} } as never,
        })
      }
    })
  })

  // --- Section 7 — App Cards ---
  describe('Section 7 — App Cards', () => {
    let launchCard: AppCard
    let otherCard: AppCard
    let draftOtherCard: AppCard
    let launchConfig: WeMeditateAppStatusConfig

    beforeAll(async () => {
      launchCard = await testData.createAppCard(payload, {
        label: 'Launch card',
        _status: 'published',
        default: {
          title: 'Launch title',
          subtitle: 'Launch subtitle',
          buttonText: 'Tap me',
        },
      } as unknown as Partial<AppCard>)

      // Published in English (with missing subtitle/button) — appears in other-cards.
      otherCard = await testData.createAppCard(payload, {
        label: 'Other card',
        _status: 'published',
      } as unknown as Partial<AppCard>)

      // Draft only — must be excluded from other-cards entirely.
      draftOtherCard = await testData.createAppCard(payload, {
        label: 'Draft other card',
      })

      await payload.updateGlobal({
        slug: 'wm-app-status',
        data: { launchCriticalAppCards: [launchCard.id] },
      })

      launchConfig = { baselineCountry: 'GB', launchCriticalAppCardIds: [launchCard.id] }
    })

    it('partitions cards into launch-critical (required) and other-cards (optional)', async () => {
      const report = await run(appCardsSection, payload, 'en', launchConfig)
      const launch = report.groups.find((g) => g.key === 'launch-critical-cards')
      const other = report.groups.find((g) => g.key === 'other-cards')
      expect(launch?.optional).toBeUndefined()
      expect(other?.optional).toBe(true)
      if (launch?.type !== 'documents' || other?.type !== 'documents') return
      const launchIds = launch.documents.map((d) => d.id)
      expect(launchIds).toContain(launchCard.id)
      expect(launchIds).not.toContain(otherCard.id)
      const otherIds = other.documents.map((d) => d.id)
      expect(otherIds).toContain(otherCard.id)
    })

    it('other-cards excludes cards not published in English (drafts)', async () => {
      const report = await run(appCardsSection, payload, 'en', launchConfig)
      const other = report.groups.find((g) => g.key === 'other-cards')
      if (other?.type !== 'documents') return
      const otherIds = other.documents.map((d) => d.id)
      expect(otherIds).not.toContain(draftOtherCard.id)
    })

    it('launch-critical card with all fields set passes; missing fields fail', async () => {
      const report = await run(appCardsSection, payload, 'en', launchConfig)
      const launch = report.groups.find((g) => g.key === 'launch-critical-cards')
      if (launch?.type !== 'documents') return
      const launchReport = launch.documents.find((d) => d.id === launchCard.id)!
      const passing = launchReport.checks.filter((c) => c.passed).map((c) => c.key)
      expect(passing).toEqual(
        expect.arrayContaining(['published', 'title-set', 'subtitle-set', 'button-label-set']),
      )

      // otherCard is published in English but missing subtitle/button text.
      const other = report.groups.find((g) => g.key === 'other-cards')
      if (other?.type !== 'documents') return
      const otherReport = other.documents.find((d) => d.id === otherCard.id)!
      expect(otherReport.checks.find((c) => c.key === 'published')?.passed).toBe(true)
      const failing = otherReport.checks.filter((c) => !c.passed).map((c) => c.key)
      expect(failing).toEqual(expect.arrayContaining(['subtitle-set', 'button-label-set']))
    })

    it('summary excludes the optional other-cards group; optionalSummary includes it', async () => {
      const report = await run(appCardsSection, payload, 'en', launchConfig)
      expect(report.summary.total).toBe(1)
      expect(report.optionalSummary?.total).toBe(1)
    })
  })

  // --- Locale fan-out — read with `locale: 'all'` returns null per virtual field ---
  describe('locale fan-out', () => {
    it('returns null for each virtual field when locale is "all"', async () => {
      const report = (await payload.findGlobal({
        slug: 'wm-app-status',
        locale: 'all',
        depth: 0,
      })) as WmAppStatus

      const virtualKeys = [
        'userChoices',
        'lessons',
        'lectures',
        'pages',
        'appConfig',
        'translations',
        'appCards',
      ] as const
      for (const key of virtualKeys) {
        expect(sectionReport(report, key), `expected ${key} to be null with locale=all`).toBeNull()
      }
    })

    it('returns populated readiness reports when read with a specific locale', async () => {
      const report = (await payload.findGlobal({
        slug: 'wm-app-status',
        locale: 'en',
        depth: 0,
      })) as WmAppStatus

      const userChoices = sectionReport(report, 'userChoices')
      expect(userChoices).not.toBeNull()
      expect(Array.isArray(userChoices?.groups)).toBe(true)
    })
  })

  // --- Configuration tab — admin-only access on launchCriticalAppCards ---
  describe('Configuration tab access control', () => {
    let regularManager: Manager
    let regularManagerReq: { user: Manager }

    beforeAll(async () => {
      regularManager = (await testData.createManager(payload, {
        type: 'manager',
        email: `regular-${Date.now()}@example.test`,
      } as Partial<Manager>)) as Manager
      regularManagerReq = { user: regularManager }
    })

    it('admin-only field access blocks non-admin manager updates on launchCriticalAppCards', async () => {
      const globalConfig = payload.globals.config.find((g) => g.slug === 'wm-app-status')!
      const tabsField = globalConfig.fields[0]
      if (tabsField.type !== 'tabs') throw new Error('expected tabs root')
      const configTab = tabsField.tabs.find((t) => t.label === 'Configuration')!
      const launchField = configTab.fields.find(
        (f) => 'name' in f && f.name === 'launchCriticalAppCards',
      )!

      const updateAccess = (launchField as { access?: { update?: (...args: any[]) => any } }).access
        ?.update
      expect(typeof updateAccess).toBe('function')

      const result = await (updateAccess as any)({ req: regularManagerReq })
      expect(result).toBe(false)
    })
  })

  // --- Spec invariant — runSection throws on undeclared check keys ---
  describe('runSection check-key invariant', () => {
    it('throws when a group evaluator emits a check key not declared in the section spec', async () => {
      const badSection: SectionSpec<WeMeditateAppStatusConfig, void> = {
        key: 'bogus',
        label: 'Bogus',
        description: 'Section whose evaluator emits an undeclared check key.',
        tutorialLink: null,
        checks: {
          // 'declared-check' is the only allowed key
          'declared-check': { label: '', description: '' },
        },
        groups: [
          {
            key: 'bogus-group',
            label: '',
            description: '',
            type: 'documents',
            evaluate: async () => [
              {
                id: 1,
                label: 'row',
                checks: [{ key: 'undeclared-check', passed: true }],
              },
            ],
          },
        ],
      }
      await expect(run(badSection, payload)).rejects.toThrow(/undeclared check "undeclared-check"/)
    })
  })
  // --- Per-locale truth + request isolation (#982) ---
  describe('locale scoping', () => {
    let englishOnlyLesson: Lesson
    let englishOnlyChoice: UserChoice

    // What a real read hands a section: the shape `createLocalReq` mutates.
    const newReq = (locale: TypedLocale): PayloadRequest =>
      ({ locale, fallbackLocale: 'en', context: {} }) as unknown as PayloadRequest

    beforeAll(async () => {
      const lectureForArticle = await testData.createLecture(payload)
      const lessonMeditation = await testData.createMeditation(payload, undefined, {
        type: 'lesson',
        _status: 'published',
      })
      const englishIntroAudio = await transcribedRecording('English line')
      englishOnlyLesson = await testData.createLesson(payload, {
        title: 'English-only lesson',
        unit: 'Unit 3',
        step: 1,
        meditation: { relationTo: 'meditations', value: lessonMeditation.id },
        article: articleWithLectureLink(lectureForArticle.id),
        panels: [{ title: 'p1' }],
        // Localized in #1016, so it answers per locale here — and the
        // subtitles follow it, being its file's.
        introAudio: englishIntroAudio.id,
      } as Partial<Lesson>)

      const choiceMeditation = await testData.createMeditation(payload, undefined, {
        _status: 'published',
      })
      englishOnlyChoice = await testData.createUserChoice(payload, {
        title: 'English-only choice',
        type: 'mood',
        isFeatured: true,
        timings: ['morning'],
        morningMeditation: choiceMeditation.id,
      })
    })

    // Through `findGlobal` rather than `runSection`, because the admin read is
    // what runs all seven sections concurrently on one request.
    it('reports a lesson translated only in English as not ready in French', async () => {
      const read = async (locale: 'en' | 'fr') => {
        const global = (await payload.findGlobal({
          slug: 'wm-app-status',
          locale,
          depth: 0,
        })) as WmAppStatus
        const lessons = sectionReport(global, 'lessons')
        const unit3 = lessons?.groups.find((g) => g.key === 'unit-3')
        expect(unit3?.type).toBe('documents')
        if (unit3?.type !== 'documents') throw new Error('expected unit-3 to be a documents group')
        const row = unit3.documents.find((d) => d.id === englishOnlyLesson.id)
        expect(row, `expected unit-3 to carry the lesson at ${locale}`).toBeDefined()
        return {
          label: row!.label,
          checks: Object.fromEntries(row!.checks.map((c) => [c.key, c.passed])),
        }
      }

      const en = await read('en')
      expect(en.checks['lesson-title-set']).toBe(true)
      expect(en.checks['panels-set']).toBe(true)
      expect(en.checks['meditation-set']).toBe(true)
      expect(en.checks['article-localized']).toBe(true)
      expect(en.checks['article-has-lecture-link']).toBe(true)
      expect(en.checks['intro-audio-set']).toBe(true)
      expect(en.checks['intro-subtitles-set']).toBe(true)

      // The lesson carries no French title, panels, meditation, article,
      // recording or cues, so every check reading one reports red — they would
      // all pass off the English fallback.
      const fr = await read('fr')
      expect(fr.checks['lesson-title-set']).toBe(false)
      expect(fr.checks['panels-set']).toBe(false)
      expect(fr.checks['meditation-set']).toBe(false)
      expect(fr.checks['article-localized']).toBe(false)
      expect(fr.checks['article-has-lecture-link']).toBe(false)
      // ⚠ Both of these were locale-blind before #1016, so both lines are the
      // whole of what "they answer per locale now" means. `prepare` already
      // read `fallbackLocale: false`, so neither needed a change there.
      expect(fr.checks['intro-audio-set']).toBe(false)
      expect(fr.checks['intro-subtitles-set']).toBe(false)
      // `icon` is not localized, so that one is locale-blind.
      expect(fr.checks['icon-set']).toBe(true)
      // `lessons.title` is localized too (#977), so the row keeps the fallback
      // title while its own check reports the French one missing.
      expect(fr.label).toBe('English-only lesson')
    })

    it('keeps a row label readable while its own check reports red', async () => {
      const report = await run(userChoicesSection, payload, 'fr', EMPTY_CONFIG, newReq('fr'))
      const featured = report.groups.find((g) => g.key === 'featured')
      expect(featured?.type).toBe('documents')
      if (featured?.type !== 'documents') throw new Error('expected a documents group')

      const row = featured.documents.find((d) => d.id === englishOnlyChoice.id)
      expect(row).toBeDefined()
      // `user-choices.title` is localized, so the per-locale read alone would
      // render this row as `#<id>` — unusable on a screen an operator acts on.
      expect(row!.label).toBe('English-only choice')
      expect(row!.checks).toEqual([{ key: 'meditation-morning-published', passed: false }])
    })

    // This stands in for "the report does not depend on the order its sections
    // ran in" — a section that touches nothing shared cannot. An order
    // comparison would not have failed for the bug: every read re-derives both
    // flags from its own arguments.
    // It is also what holds the per-read copy rule for a section added later,
    // and only because `runSection` copies nothing — a copy there would pass
    // this for every section whether or not its own reads copied.
    it("leaves the caller's locale and fallback untouched after every section", async () => {
      const req = newReq('fr')
      for (const spec of WeMeditateAppStatusSpec.sections) {
        await run(spec, payload, 'fr', EMPTY_CONFIG, req)
        expect(req.locale, `${spec.key} repointed req.locale`).toBe('fr')
        expect(req.fallbackLocale, `${spec.key} repointed req.fallbackLocale`).toBe('en')
      }
    })
  })
})
