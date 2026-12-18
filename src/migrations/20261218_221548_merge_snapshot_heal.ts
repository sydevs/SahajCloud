import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. `20261217_213814_event_public_status` already adds `events.public_status`, its version
 * column, enum and indexes. This file exists so the newest snapshot in the chain holds them:
 * `main`'s `20261218_145937_merge_snapshot_heal` carries a later timestamp and was generated
 * without them, so the next generated migration would re-emit DDL already applied (#566).
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
