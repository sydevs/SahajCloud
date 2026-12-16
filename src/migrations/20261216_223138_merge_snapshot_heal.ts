import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. `20261209_200048_meditation_primary_node` already creates
 * `subtle_system_nodes_locales` and adds `meditations.primary_node_id` with its version twin.
 * This file exists so the newest snapshot in the chain holds them: the migrations `main` merged
 * since carry later timestamps and were generated without them, so the next generated migration
 * would re-emit DDL already applied (#566).
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
