/**
 * Every `renamedFrom` a translations schema declares has a migration carrying
 * the stored overrides across (`renameTranslationKey`,
 * `@/lib/migrations/englishKeyBackfill`). Nothing else moves them: a renamed
 * key whose sync lands alone reads blank in every locale an editor wrote it
 * in, while the words sit unread under the old key.
 *
 * The migrations are read as source text, because importing one runs nothing
 * but pulls in the database adapter.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import atlasSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import appSchema from '@/globals/WeMeditateAppTranslations/translationsSchema.json' with { type: 'json' }
import webSchema from '@/globals/WeMeditateWebTranslations/translationsSchema.json' with { type: 'json' }
import { collectTranslationLeaves, type CatalogSchema } from '@/lib/translations/catalog'

const SCHEMAS: Record<string, CatalogSchema> = {
  'sy-atlas-translations': atlasSchema as CatalogSchema,
  'wm-web-translations': webSchema as CatalogSchema,
  'wm-app-translations': appSchema as CatalogSchema,
}

/**
 * Marks the boot reconcile carried before it was deleted, and which the
 * migration wiping every stored translation left nothing to carry. They leave
 * with SahajAtlasWeb's next schema sync; this list only shrinks.
 */
const SPENT = new Set([
  'sy-atlas-translations common.chrome.back_to_results_near → search.results.back_to',
  'sy-atlas-translations common.chrome.cancel → errors.report.cancel',
  'sy-atlas-translations common.errors.browse_countries → errors.page.browse_countries',
  'sy-atlas-translations common.errors.config → errors.page.config',
  'sy-atlas-translations common.errors.generic → errors.page.generic',
  'sy-atlas-translations common.errors.no_classes → errors.page.no_classes',
  'sy-atlas-translations common.errors.not_found → errors.page.not_found',
  'sy-atlas-translations common.errors.not_found_event → errors.page.not_found_event',
  'sy-atlas-translations common.errors.not_found_region → errors.page.not_found_region',
  'sy-atlas-translations common.errors.offline → errors.page.offline',
  'sy-atlas-translations common.errors.retry → errors.page.retry',
  'sy-atlas-translations common.errors.search_label → errors.page.search_label',
  'sy-atlas-translations common.errors.see_region → errors.page.see_region',
  'sy-atlas-translations common.errors.server → errors.page.server',
  'sy-atlas-translations common.errors.unavailable → errors.page.unavailable',
  'sy-atlas-translations common.feedback.below → event.feedback.below',
  'sy-atlas-translations common.feedback.confirmed_body → event.feedback.confirmed_body',
  'sy-atlas-translations common.feedback.confirmed_title → event.feedback.confirmed_title',
  'sy-atlas-translations common.feedback.denied_body → event.feedback.denied_body',
  'sy-atlas-translations common.feedback.denied_title → event.feedback.denied_title',
  'sy-atlas-translations common.feedback.nearby → common.chrome.see_nearby',
  'sy-atlas-translations common.map.close → countries.close_map',
  'sy-atlas-translations common.map.expand → countries.expand_map',
  'sy-atlas-translations common.map.find_my_location → countries.find_my_location',
  'sy-atlas-translations common.map.location_failed → countries.location_failed',
  'sy-atlas-translations common.map.show → countries.show_map',
  'sy-atlas-translations common.report.blocked → common.form_errors.captcha_blocked',
  'sy-atlas-translations common.report.description → errors.report.description',
  'sy-atlas-translations common.report.email_label → common.form.email',
  'sy-atlas-translations common.report.email_placeholder → errors.report.email_placeholder',
  'sy-atlas-translations common.report.email_reply_help → errors.report.email_reply_help',
  'sy-atlas-translations common.report.message_label → errors.report.message_label',
  'sy-atlas-translations common.report.message_max → errors.report.message_max',
  'sy-atlas-translations common.report.message_min → errors.report.message_min',
  'sy-atlas-translations common.report.message_placeholder → errors.report.message_placeholder',
  'sy-atlas-translations common.report.sent → errors.report.sent',
  'sy-atlas-translations common.report.submit → errors.report.submit',
  'sy-atlas-translations common.report.title → errors.report.title',
  'sy-atlas-translations common.report_errors.captcha → common.form_errors.captcha',
  'sy-atlas-translations common.report_errors.disposable_email → common.form_errors.disposable_email',
  'sy-atlas-translations common.report_errors.email → common.form_errors.email',
  'sy-atlas-translations common.report_errors.send_failed → common.form_errors.send_failed',
  'sy-atlas-translations common.report_errors.urls_not_allowed → common.form_errors.urls_not_allowed',
  'sy-atlas-translations event.display.distance_away → search.results.distance_away',
  'sy-atlas-translations event.display.distance_from_place → search.results.distance_from_place',
  'sy-atlas-translations event.display.distance_from_search → search.results.distance_from_search',
  'sy-atlas-translations event.display.share_title → share.heading',
  'sy-atlas-translations filters.chrome.clear_one → filters.chrome.clear_question',
  'sy-atlas-translations filters.days.short_label → filters.days.label',
  'sy-atlas-translations filters.format.offline → common.format.offline',
  'sy-atlas-translations filters.format.online → common.format.online',
  'sy-atlas-translations filters.format.question → filters.format.label',
  'sy-atlas-translations online.page_title → countries.online_page_title',
  'sy-atlas-translations online.place_title → countries.online_place_title',
  'sy-atlas-translations online.subtitle → countries.online_subtitle',
  'sy-atlas-translations online.title → countries.online_title',
  'sy-atlas-translations registration.errors.starting_at → registration.errors.first_class',
  'sy-atlas-translations registration.form.email → common.form.your_email',
  'sy-atlas-translations submit.changes.intro → correction.changes.intro',
  'sy-atlas-translations submit.changes.more → correction.changes.more',
  'sy-atlas-translations submit.changes.nobody → correction.changes.nobody',
  'sy-atlas-translations submit.changes.nobody_on → correction.changes.nobody_on',
  'sy-atlas-translations submit.changes.none → correction.changes.none',
  'sy-atlas-translations submit.changes.now → correction.changes.now',
  'sy-atlas-translations submit.changes.other → correction.changes.other',
  'sy-atlas-translations submit.changes.remove → correction.changes.remove',
  'sy-atlas-translations submit.changes.removed → correction.changes.removed',
  'sy-atlas-translations submit.changes.report_info → correction.changes.report_info',
  'sy-atlas-translations submit.changes.report_last → correction.changes.report_last',
  'sy-atlas-translations submit.changes.report_last_unknown → correction.changes.report_last_unknown',
  'sy-atlas-translations submit.changes.stopped → correction.changes.stopped',
  'sy-atlas-translations submit.changes.title → correction.changes.title',
  'sy-atlas-translations submit.changes.undo → correction.changes.undo',
  'sy-atlas-translations submit.changes.was → correction.changes.was',
  'sy-atlas-translations submit.chrome.add_hint → countries.add_class_hint',
  'sy-atlas-translations submit.chrome.add_row → countries.add_class',
  'sy-atlas-translations submit.chrome.add_row_in → countries.add_class_in',
  'sy-atlas-translations submit.chrome.title_correct → correction.chrome.title',
  'sy-atlas-translations submit.details.contact_help → submit.contact.shown_help',
  'sy-atlas-translations submit.done.body_correct → correction.done.body_correct',
  'sy-atlas-translations submit.done.body_correct_no_city → correction.done.body_correct_no_city',
  'sy-atlas-translations submit.done.body_report → correction.done.body_report',
  'sy-atlas-translations submit.done.body_report_no_city → correction.done.body_report_no_city',
  'sy-atlas-translations submit.done.heading_report → correction.done.heading_report',
  'sy-atlas-translations submit.fix.details → correction.fix.details',
  'sy-atlas-translations submit.fix.intro → correction.fix.intro',
  'sy-atlas-translations submit.fix.nobody → correction.fix.nobody',
  'sy-atlas-translations submit.fix.other → correction.fix.other',
  'sy-atlas-translations submit.fix.stopped → correction.fix.stopped',
  'sy-atlas-translations submit.fix.title → correction.fix.title',
  'sy-atlas-translations submit.fix.when → correction.fix.when',
  'sy-atlas-translations submit.fix.where → correction.fix.where',
  'sy-atlas-translations submit.note.details_label → correction.note.details_label',
  'sy-atlas-translations submit.note.last_known → correction.note.last_known',
  'sy-atlas-translations submit.note.last_question → correction.note.last_question',
  'sy-atlas-translations submit.note.last_unsure → correction.note.last_unsure',
  'sy-atlas-translations submit.note.nobody_date → correction.note.nobody_date',
  'sy-atlas-translations submit.note.nobody_default → correction.note.nobody_default',
  'sy-atlas-translations submit.note.nobody_default_on → correction.note.nobody_default_on',
  'sy-atlas-translations submit.note.nobody_intro → correction.note.nobody_intro',
  'sy-atlas-translations submit.note.nobody_placeholder → correction.note.nobody_placeholder',
  'sy-atlas-translations submit.note.nobody_title → correction.note.nobody_title',
  'sy-atlas-translations submit.note.other_label → correction.note.other_label',
  'sy-atlas-translations submit.note.other_placeholder → correction.note.other_placeholder',
  'sy-atlas-translations submit.note.other_required → correction.note.other_required',
  'sy-atlas-translations submit.note.other_title → correction.note.other_title',
  'sy-atlas-translations submit.note.stopped_default → correction.note.stopped_default',
  'sy-atlas-translations submit.note.stopped_intro → correction.note.stopped_intro',
  'sy-atlas-translations submit.note.stopped_placeholder → correction.note.stopped_placeholder',
])

function declared(): string[] {
  return Object.entries(SCHEMAS).flatMap(([slug, schema]) =>
    collectTranslationLeaves(schema)
      .filter((leaf) => leaf.renamedFrom !== undefined)
      .map((leaf) => `${slug} ${leaf.renamedFrom} → ${leaf.path}`),
  )
}

function migrated(): Set<string> {
  const dir = path.resolve(process.cwd(), 'src/migrations')
  const out = new Set<string>()
  for (const name of readdirSync(dir).filter((file) => file.endsWith('.ts'))) {
    const source = readFileSync(path.join(dir, name), 'utf8')
    for (const call of source.matchAll(/renameTranslationKey\([^{]*\{([^}]*)\}/g)) {
      const arg = (key: string) => call[1]!.match(new RegExp(`${key}:\\s*'([^']+)'`))?.[1]
      out.add(`${arg('global')} ${arg('from')} → ${arg('to')}`)
    }
  }
  return out
}

describe('translation key renames', () => {
  it('ships a migration for every renamedFrom a schema declares', () => {
    const done = migrated()
    const missing = declared().filter((rename) => !done.has(rename) && !SPENT.has(rename))
    expect(missing).toEqual([])
  })

  it('lists as spent only marks a schema still declares', () => {
    const live = new Set(declared())
    expect([...SPENT].filter((rename) => !live.has(rename))).toEqual([])
  })
})
