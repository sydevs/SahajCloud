import { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

/**
 * No DDL: the snapshot alone. `20261217_213814_event_public_status` merged with a timestamp above
 * this branch's `20261218_005009_sitemap_content_changed_at`, so the newest snapshot no longer
 * held the `content_changed_at` columns and the next generated migration re-emitted them
 * (src/migrations/AGENTS.md, "The out-of-order snapshot trap").
 */
export async function up(_args: MigrateUpArgs): Promise<void> {}

export async function down(_args: MigrateDownArgs): Promise<void> {}
