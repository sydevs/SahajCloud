import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

import { archiveGroupKeys } from '@/lib/migrations/translationArchive'

// Data only, no DDL: the `.json` is the prior snapshot re-stamped (`src/migrations/AGENTS.md`).
//
// ⚠ **This must stay ahead of the DDL that drops `common_report_errors`**
// (`20261201_012019_atlas_sync_widget_schema`). SahajAtlasWeb renamed these seven keys out of that
// group, and the boot reconciliation carries a renamed key's translations across — but it runs in
// `onInit`, after the migrations, so the column it would read from is already gone. Recording the
// words here, while the column still exists, is what the restore then finds. Ten locales hold
// them.
const SLUG = 'sy-atlas-translations'
const TABLE = 'sy_atlas_translations'
const GROUP = 'common_report_errors'

// Named individually rather than swept wholesale: a key nothing declares any more has no reader to
// restore it to, and an archive entry for one would never be read.
const RENAMED_AWAY = [
  'email',
  'captcha',
  'send_failed',
  'disposable_email',
  'urls_not_allowed',
  'message',
  'message_max',
] as const

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await archiveGroupKeys(db, { slug: SLUG, table: TABLE, group: GROUP, keys: RENAMED_AWAY })
}

// The archive is additive and read only where a declared key is absent, so leaving it in place
// costs nothing and a rollback that restored the column would want it.
export async function down(_args: MigrateDownArgs): Promise<void> {}
