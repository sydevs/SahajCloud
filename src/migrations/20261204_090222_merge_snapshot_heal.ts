import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. This migration exists for its snapshot alone.
 *
 * Every statement the generator emitted here is already shipped by this branch:
 * 20261122_213242 adds the two page-tag tables, their enums and `subtle-system`;
 * 20261123_001950 adds the app's reminder slot, its foreign key and its index;
 * 20261125_191100 makes that slot NOT NULL. 20261204_011111 and 20261204_015320 carry
 * later timestamps off `main`, which never saw any of it, so the newest snapshot on disk
 * described a schema without them and the next migrate:create would have re-emitted them
 * — DDL that aborts the boot migration on a database that already ran it (#566).
 *
 * This file's .json was generated on the merged tree, so it describes every branch and
 * supersedes each earlier heal on this one. Keep the timestamp: it is what makes it newest.
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
