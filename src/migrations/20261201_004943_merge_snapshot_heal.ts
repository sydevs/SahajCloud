import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. This migration exists for its snapshot alone.
 *
 * 20261124_042718_import_created_regions already adds "imports"."created_regions". Every
 * migration from 20261126_180000_atlas_drop_status_chips to
 * 20261128_010000_atlas_filter_more_area carries a later timestamp off a branch that never
 * saw that column, so the newest snapshot on disk described a schema without it. The next
 * migrate:create would have diffed against that and re-emitted the ADD COLUMN, which aborts
 * the boot migration on a database that already ran it (#566).
 *
 * This file's .json was generated on the merged tree, so it is the first snapshot that
 * describes both branches. Keep the timestamp: it is what makes it newest.
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
