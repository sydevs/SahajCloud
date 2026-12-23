import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. `20261223_002108_events_sync_fields` already adds the `sync_source` and `sync_id`
 * columns and the `syncSyCenters` task slug. This file exists so the newest snapshot in the chain
 * holds them: `20261223_160651_atlas_drop_filters_place` carries a later timestamp and was
 * generated on a branch without them, so the next generated migration would re-emit DDL already
 * applied (#566).
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
