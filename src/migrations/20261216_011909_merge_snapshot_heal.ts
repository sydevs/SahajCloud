import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. `20261214_232114_tz_value_order` already reorders the five `*_tz` enums to each
 * value's own name. This file exists so the newest snapshot in the chain holds that order:
 * `20261214_232452_merge_map_page_storage` carries a later timestamp and was generated on a
 * branch without the reorder, so the next generated migration would re-emit it — 581 members
 * dropped and recreated across five types, already applied.
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
