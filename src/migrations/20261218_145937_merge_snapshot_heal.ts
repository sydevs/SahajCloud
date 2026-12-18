import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. `20261216_194302_add_client_nominated_pages` already adds `clients.nominated_pages`.
 * This file exists so the newest snapshot in the chain holds it:
 * `20261218_025631_regions_level_default_from_link` carries a later timestamp than `main`'s heal and
 * was generated without it, so the next generated migration would re-emit DDL already applied (#566).
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
