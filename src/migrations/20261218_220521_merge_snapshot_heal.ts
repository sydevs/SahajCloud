import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL. `20261218_005009_sitemap_content_changed_at` already adds `content_changed_at` to
 * `regions` and `events`, and `version_content_changed_at` to `_events_v`. This file exists so the
 * newest snapshot in the chain holds them: `main`'s `20261218_145937_merge_snapshot_heal` carries a
 * later timestamp than this branch's migration and was generated without it, so the next generated
 * migration would re-emit DDL already applied (#566).
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
