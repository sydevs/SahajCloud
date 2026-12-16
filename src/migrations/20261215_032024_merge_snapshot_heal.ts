import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. This migration exists for its snapshot alone.
 *
 * Every statement the generator emitted here is already shipped by this branch's
 * 20261209_200048, which creates subtle_system_nodes_locales and adds
 * meditations.primary_node_id with its version twin. Main's later-merged migrations carry
 * earlier timestamps and never saw either, so the newest snapshot on disk described a
 * schema without them and the next migrate:create would have re-emitted that DDL —
 * which fails on replay and aborts the boot migration on any database that already ran
 * it (#566).
 *
 * Keep the timestamp: it is what makes this snapshot newest, and so the only one the
 * next migrate:create reads. It holds both branches' schema, including the timezone
 * enum order 20261214_232114 wrote, which this snapshot is regenerated against on every
 * merge rather than healed a second time — one heal is enough, however often the branch
 * merges main (#1261).
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
