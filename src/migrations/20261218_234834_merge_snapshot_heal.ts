import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. `20261217_213814_event_public_status` already adds `events.public_status`. This file
 * exists so the newest snapshot in the chain holds it: `20261218_224740_merge_snapshot_heal` carries
 * a later timestamp and was generated without it, so the next generated migration would re-emit
 * DDL already applied (#566).
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
