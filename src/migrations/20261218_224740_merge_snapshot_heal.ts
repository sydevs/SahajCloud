import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL: every statement this run emitted is already shipped by
 * `20261217_180150_clients_websites_apps`. Merging `main` landed a newer snapshot that predates it,
 * so `migrate:create` diffed against the gap. The `.json` beside this file is the merged schema,
 * and keeping it is the whole point of the migration.
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
