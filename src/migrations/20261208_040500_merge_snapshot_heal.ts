import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. This migration exists for its snapshot alone.
 *
 * Every statement the generator emitted here is already shipped by this branch:
 * 20261122_213242 adds the two page-tag tables, their enums and 'subtle-system';
 * 20261123_001950 adds the app's reminder slot, its foreign key and its index;
 * 20261125_191100 makes that slot NOT NULL. Main's 20261208_002411 carries a later
 * timestamp and never saw any of it, so the newest snapshot on disk described a schema
 * without them and the next migrate:create would have re-emitted them — DDL that aborts
 * the boot migration on a database that already ran it (#566).
 *
 * Main's 20261208_002411 adds submit_duplicate to both translations tables. This file is
 * newer, so it is the only snapshot the next migrate:create reads, and those two columns
 * are folded in here rather than left to be re-emitted.
 *
 * managers.email_bounced_at and the three-month event_verification default are folded in
 * for the same reason, and that gap is main's, not this branch's: 20261205_155245 was
 * generated without seeing 20261205_060324 or 20261205_154729 and merged behind them, and
 * main's own heal, 20261207_210531, restored only regions.iso_code. Both are shipped and
 * applied, so a re-emission would abort the boot migration on any database holding them.
 *
 * ⚠ Main's own pending atlas state is held as main left it: the eight retired atlas
 * groups are still declared in this snapshot, so the next migrate:create still emits
 * their drop. #1372 holds that work, and this heal does not swallow it.
 *
 * It supersedes this branch's earlier heal, 20261207_210554. Keep the timestamp: it is
 * what makes it newest.
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
