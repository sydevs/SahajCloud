import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. This migration exists for its snapshot alone.
 *
 * Every statement the generator emitted here is already shipped by this branch:
 * 20261122_213242 adds the two page-tag tables, their enums and 'subtle-system';
 * 20261123_001950 adds the app's reminder slot, its foreign key and its index;
 * 20261125_191100 makes that slot NOT NULL. 20261205_170005 carries a later
 * timestamp off main, which never saw any of it, so the newest snapshot on disk
 * described a schema without them and the next migrate:create would have re-emitted
 * them — DDL that aborts the boot migration on a database that already ran it (#566).
 *
 * Main's own heal, 20261207_210531, carries regions.iso_code and its unique index. This
 * file is newer, so it is the only snapshot the next migrate:create reads, and that
 * column is folded in here rather than left to be re-emitted.
 *
 * ⚠ Generated with main's own pending atlas state held as main left it: the eight
 * retired atlas groups declared again and submit.duplicate (#1361) left out, so this
 * snapshot still lacks the column and keeps the retired ones. The next migrate:create
 * therefore still emits main's add and drops — this heal does not swallow them.
 *
 * It supersedes this branch's earlier heal, 20261205_084855. Keep the timestamp: it is
 * what makes it newest.
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
