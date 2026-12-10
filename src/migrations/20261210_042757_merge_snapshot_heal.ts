import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. This migration exists for its snapshot alone.
 *
 * Every statement the generator emitted here is already shipped: main's
 * 20261209_174112 adds 'checkCachePurge' to both payload-jobs task-slug enums. This
 * branch's 20261209_200048 carries a later timestamp and never saw it, so the newest
 * snapshot on disk described a schema without the value and the next migrate:create
 * would have re-emitted the ADD VALUE — which throws 'enum label already exists' and
 * aborts the boot migration on any database that already ran it (#566).
 *
 * Keep the timestamp: it is what makes this snapshot newest, and so the only one the
 * next migrate:create reads. It holds both branches' schema — the enum value, and this
 * branch's meditations.primary_node_id and subtle_system_nodes_locales.
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
