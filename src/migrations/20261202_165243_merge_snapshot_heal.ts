import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. This migration exists for its snapshot alone.
 *
 * 20261201_012019_atlas_sync_widget_schema already adds common_format, common_form and
 * common_form_errors (and their version_ columns). 20261201_180000, 20261201_233540 and
 * 20261202_090000 carry later timestamps off branches that never saw those columns, so the
 * newest snapshot on disk described a schema without them, and the next migrate:create would
 * have re-emitted the three ADD COLUMNs, which aborts the boot migration on a database that
 * already ran them (#566).
 *
 * ⚠ The snapshot keeps common_report_errors on purpose. The boot's rename reads seven keys'
 * words out of that column, so it outlives its declaration by one deploy (#1324), and this
 * snapshot still holding it is what makes the follow-up's migrate:create emit its drop. It was
 * generated on the merged tree with that group declared for the generation run only.
 *
 * Keep the timestamp: it is what makes this snapshot newest.
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
