import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. `20261216_194302_add_client_nominated_pages` already adds `clients.nominated_pages`.
 * This file exists so the newest snapshot in the chain holds it: `main`'s own
 * `20261216_223138_merge_snapshot_heal` carries a later timestamp and was generated without it, so
 * the next generated migration would re-emit DDL already applied (#566).
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
