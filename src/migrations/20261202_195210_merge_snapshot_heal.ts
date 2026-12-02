import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. This migration exists for its snapshot alone.
 *
 * Every statement the generator emitted here is already shipped by this branch:
 * 20261122_213242 adds the two page-tag tables, their enums and `subtle-system`;
 * 20261123_001950 adds the app's reminder slot, its foreign key and its index;
 * 20261125_191100 makes that slot NOT NULL. 20261201_233540, 20261202_090000 and
 * 20261202_165243 carry later timestamps off `main`, which never saw any of it, so the
 * newest snapshot on disk described a schema without them and the next migrate:create
 * would have re-emitted them — DDL that aborts the boot migration on a database that
 * already ran it (#566).
 *
 * ⚠ This snapshot does NOT carry `common_report_errors`, which 20261202_165243's does
 * on purpose: the boot rename reads seven keys' words out of that column, so it outlives
 * its declaration by one deploy (#1324), and a snapshot still holding it is what makes a
 * later migrate:create emit its drop. Generated from the merged config, which no longer
 * declares the group, this one leaves the column unnamed — so the drop is neither run
 * here nor emitted later, and the column survives in production until a migration names
 * it. Dropping it from this deploy instead would take the words away before the rename
 * reads them.
 *
 * Keep the timestamp: it is what makes this snapshot newest.
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
