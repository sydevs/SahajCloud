import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

// The auto-title templates move from the `event.title` leaf group to `event.auto_title`
// (SahajAtlasWeb#318 declares the new name). A leaf group is one localized jsonb column, so the
// rename keeps every editor-written template in place. The generated diff would drop one column
// and add another, which loses them. Both the live and the version tables are renamed.
// The `.json` is the prior snapshot with the two columns renamed.

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "sy_atlas_translations_locales" RENAME COLUMN "event_title" TO "event_auto_title";
    ALTER TABLE "_sy_atlas_translations_v_locales" RENAME COLUMN "version_event_title" TO "version_event_auto_title";
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "sy_atlas_translations_locales" RENAME COLUMN "event_auto_title" TO "event_title";
    ALTER TABLE "_sy_atlas_translations_v_locales" RENAME COLUMN "version_event_auto_title" TO "version_event_title";
  `)
}
