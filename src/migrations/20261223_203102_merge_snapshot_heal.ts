import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL: the snapshot alone. `20261218_005009_sitemap_content_changed_at` already adds the three
 * `content_changed_at` columns, but `main`'s `20261223_195114_merge_snapshot_heal` merged with a
 * later timestamp and was generated without them, so the next generated migration would re-emit
 * DDL already applied (src/migrations/AGENTS.md, "The out-of-order snapshot trap").
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
