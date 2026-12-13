import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. `20261210_201250_client_language_pages` already adds `clients.canonical_pages` and
 * `clients.site_language_pages`. This file exists so the newest snapshot in the chain holds
 * them: `main`'s two event-localization migrations carry later timestamps and were generated
 * without those columns, so the next generated migration would re-emit DDL already applied.
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
