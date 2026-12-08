import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * Snapshot heal, no DDL. `20261205_155245_region_iso_code` (regions.iso_code and its unique index)
 * merged behind `20261205_170005_atlas_sync_629`, whose snapshot never saw it, and
 * `migrate:create` diffs against the newest snapshot alone (#566). This snapshot is that one plus
 * the iso_code column and index, so the next generated migration does not re-add them.
 */

export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
